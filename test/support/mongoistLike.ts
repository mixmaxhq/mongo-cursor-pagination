import {
  AggregateOptions,
  Collection,
  CreateIndexesOptions,
  Db,
  DeleteOptions,
  Document,
  Filter,
  FindOptions,
  IndexSpecification,
  InsertOneOptions,
  BulkWriteOptions,
  MongoClient,
  MongoClientOptions,
  ObjectId,
} from 'mongodb';

/**
 * A mongoist-shaped database for the `DRIVER=mongoist` test run.
 *
 * This package supports mongoist collections by duck typing: it calls `findAsCursor(query,
 * projection)` and `aggregateAsCursor(pipeline, options)` when a collection has them, and passes
 * `findOne` a projection as its second argument. Mongoist itself can't be a dev dependency here:
 * upstream `mongoist` 4.x uses MongoDB driver 6 (bson 6, which can't be mixed with this package's
 * bson 7) and `@mixmaxhq/mongoist` is a restricted package that this public repository's CI can't
 * install. So this reproduces the part of mongoist's API that this package and its tests use, on
 * top of the same driver mongoist 5 uses, following mongoist's own lib/collection.js and
 * lib/cursor.js: cursor options are recorded and applied to the driver cursor only when results
 * are first read, `findOne(query, projection)` reads through `findAsCursor`, and inserts give a
 * document without a truthy `_id` a new ObjectId and write with `{ w: 1, ordered: true }`.
 */

const WRITE_OPTIONS = { writeConcern: { w: 1 }, ordered: true };

type CursorOperation = 'collation' | 'hint' | 'limit' | 'skip' | 'sort';

interface DriverCursor {
  toArray(): Promise<Document[]>;
  next(): Promise<Document | null>;
  close(): Promise<void>;
  closed: boolean;
}

export class MongoistLikeCursor {
  private readonly options: Partial<Record<CursorOperation, unknown>> = {};
  private cursor: Promise<DriverCursor> | null = null;

  constructor(private readonly cursorFactory: () => DriverCursor) {}

  collation(value: unknown): this {
    return this.record('collation', value);
  }

  hint(value: unknown): this {
    return this.record('hint', value);
  }

  limit(value: unknown): this {
    return this.record('limit', value);
  }

  skip(value: unknown): this {
    return this.record('skip', value);
  }

  sort(value: unknown): this {
    return this.record('sort', value);
  }

  async toArray(): Promise<Document[]> {
    return (await this.getCursor()).toArray();
  }

  async next(): Promise<Document | null> {
    const cursor = await this.getCursor();
    return cursor.closed ? null : cursor.next();
  }

  async close(): Promise<void> {
    return (await this.getCursor()).close();
  }

  private record(operation: CursorOperation, value: unknown): this {
    this.options[operation] = value;
    return this;
  }

  private getCursor(): Promise<DriverCursor> {
    if (!this.cursor) {
      this.cursor = Promise.resolve().then(() => {
        let cursor: any = this.cursorFactory();
        for (const [operation, value] of Object.entries(this.options)) {
          cursor = cursor[operation](value);
        }
        return cursor;
      });
    }
    return this.cursor;
  }
}

export class MongoistLikeCollection {
  constructor(private readonly collection: Collection<Document>) {}

  findAsCursor(
    query?: Filter<Document>,
    projection?: Document,
    opts?: FindOptions
  ): MongoistLikeCursor {
    return new MongoistLikeCursor(() =>
      this.collection.find(query, Object.assign({ projection }, opts))
    );
  }

  findOne(query?: Filter<Document>, projection?: Document, opts?: FindOptions) {
    return this.findAsCursor(query, projection, opts).next();
  }

  aggregateAsCursor(pipeline: Document[], opts?: AggregateOptions): MongoistLikeCursor {
    return new MongoistLikeCursor(() => this.collection.aggregate(pipeline, opts || {}));
  }

  async insertOne(doc: Document, opts?: InsertOneOptions): Promise<Document> {
    if (!doc._id) doc._id = new ObjectId();
    await this.collection.insertOne(doc, Object.assign({}, WRITE_OPTIONS, opts));
    return doc;
  }

  async insertMany(docs: Document[], opts?: BulkWriteOptions): Promise<Document[]> {
    for (const doc of docs) {
      if (!doc._id) doc._id = new ObjectId();
    }
    await this.collection.insertMany(docs, Object.assign({}, WRITE_OPTIONS, opts));
    return docs;
  }

  createIndex(index: IndexSpecification, opts?: CreateIndexesOptions): Promise<string> {
    return this.collection.createIndex(index, opts || {});
  }

  deleteMany(query: Filter<Document>, opts?: DeleteOptions) {
    return this.collection.deleteMany(query, Object.assign({}, WRITE_OPTIONS, opts));
  }
}

export class MongoistLikeDb {
  constructor(private readonly client: MongoClient, private readonly db: Db) {}

  collection(name: string): MongoistLikeCollection {
    return new MongoistLikeCollection(this.db.collection(name));
  }

  close(): Promise<void> {
    return this.client.close();
  }
}

/**
 * Connects like `mongoist(uri)`: the database is the one named in the URI, or the driver's default.
 */
export async function connect(uri: string, options?: MongoClientOptions): Promise<MongoistLikeDb> {
  const client = await MongoClient.connect(uri, options);
  return new MongoistLikeDb(client, client.db());
}
