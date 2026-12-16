import { Collection, Document, ObjectId } from 'mongodb';
import * as paging from '../src/index';
import bsonUrlEncoding from '../src/utils/bsonUrlEncoding';
import { MongoistLikeCollection } from './support/mongoistLike';

// Checks, without a database, that this package takes its mongoist path (findAsCursor,
// aggregateAsCursor, findOne with a projection) for a mongoist-shaped collection, and that the
// mongoist-shaped stand-in used by the `DRIVER=mongoist` run applies cursor options the way
// mongoist does. The database-backed suites cover the results against a real mongod.

interface FakeDriverCursor {
  calls: Array<[string, unknown]>;
  closed: boolean;
  toArray(): Promise<Document[]>;
  next(): Promise<Document | null>;
  close(): Promise<void>;
}

function fakeDriverCursor(docs: Document[]): FakeDriverCursor {
  const cursor: any = { calls: [], closed: false };
  for (const operation of ['collation', 'hint', 'limit', 'skip', 'sort']) {
    cursor[operation] = (value: unknown) => {
      cursor.calls.push([operation, value]);
      return cursor;
    };
  }
  cursor.toArray = async () => docs;
  cursor.next = async () => docs[0] || null;
  cursor.close = async () => undefined;
  return cursor;
}

function fakeDriverCollection(cursors: {
  find?: FakeDriverCursor[];
  aggregate?: FakeDriverCursor[];
}) {
  const findCursors = [...(cursors.find || [])];
  const aggregateCursors = [...(cursors.aggregate || [])];
  return {
    find: jest.fn(() => findCursors.shift()),
    aggregate: jest.fn(() => aggregateCursors.shift()),
  };
}

function mongoistCollection(driverCollection: ReturnType<typeof fakeDriverCollection>) {
  return (new MongoistLikeCollection(
    (driverCollection as unknown) as Collection<Document>
  ) as unknown) as Collection<Document>;
}

const ids = [
  new ObjectId('58164d86f69ab45942c6ff3a'),
  new ObjectId('58164d86f69ab45942c6ff39'),
  new ObjectId('58164d86f69ab45942c6ff38'),
];

describe('mongoist-shaped collections', () => {
  const originalCollation = paging.config.COLLATION;
  afterEach(() => {
    paging.config.COLLATION = originalCollation;
  });

  it('pages find() through findAsCursor with the projection and cursor options', async () => {
    const cursor = fakeDriverCursor(ids.map((_id, counter) => ({ _id, counter })));
    const driverCollection = fakeDriverCollection({ find: [cursor] });

    const response = await paging.find(mongoistCollection(driverCollection), {
      query: { color: 'blue' },
      limit: 2,
      fields: { counter: 1 },
      hint: '_id_',
      collation: { locale: 'en' },
    });

    expect(driverCollection.find).toHaveBeenCalledTimes(1);
    expect(driverCollection.aggregate).not.toHaveBeenCalled();
    const [query, options] = driverCollection.find.mock.calls[0] as any[];
    expect(query).toEqual({ $and: [{}, { color: 'blue' }] });
    expect(options.projection).toEqual(expect.objectContaining({ counter: 1 }));
    expect(cursor.calls).toEqual([
      ['collation', { locale: 'en' }],
      ['sort', { _id: -1 }],
      ['limit', 3],
      ['hint', '_id_'],
    ]);
    expect(response.results.map((doc) => doc.counter)).toEqual([0, 1]);
    expect(response.hasNext).toBe(true);
    expect(bsonUrlEncoding.decode(response.next as string)).toEqual(ids[1]);
  });

  it('reads the paginated field of `after` with findOne and a projection', async () => {
    const afterCursor = fakeDriverCursor([{ counter: 7 }]);
    const pageCursor = fakeDriverCursor([]);
    const driverCollection = fakeDriverCollection({ find: [afterCursor, pageCursor] });

    await paging.find(mongoistCollection(driverCollection), {
      paginatedField: 'counter',
      after: ids[0] as any,
      limit: 2,
    });

    expect(driverCollection.find).toHaveBeenCalledTimes(2);
    expect(driverCollection.find.mock.calls[0]).toEqual([
      { _id: ids[0] },
      { projection: { counter: true, _id: false } },
    ]);
    // The page starts after the value findOne read for `after` (7), not after a missing value.
    const [pageQuery] = driverCollection.find.mock.calls[1] as any[];
    expect(pageQuery.$and[0]).toEqual({
      $or: [
        { counter: { $lt: 7 } },
        { counter: null },
        { counter: { $eq: 7 }, _id: { $lt: ids[0] } },
      ],
    });
  });

  it('runs aggregate() through aggregateAsCursor with the aggregation options', async () => {
    paging.config.COLLATION = { locale: 'en' };
    const cursor = fakeDriverCursor(ids.map((_id) => ({ _id })));
    const driverCollection = fakeDriverCollection({ aggregate: [cursor] });

    const response = await paging.aggregate(mongoistCollection(driverCollection), {
      aggregation: [{ $match: { color: 'blue' } }],
      limit: 2,
      options: { allowDiskUse: true },
    });

    expect(driverCollection.find).not.toHaveBeenCalled();
    expect(driverCollection.aggregate).toHaveBeenCalledWith(
      [{ $match: { color: 'blue' } }, { $match: {} }, { $sort: { _id: -1 } }, { $limit: 3 }],
      { allowDiskUse: true, collation: { locale: 'en' } }
    );
    expect(response.results).toEqual([{ _id: ids[0] }, { _id: ids[1] }]);
    expect(response.hasNext).toBe(true);
  });

  it('runs search() through aggregateAsCursor', async () => {
    const cursor = fakeDriverCursor([{ _id: ids[0], score: 1 }]);
    const driverCollection = fakeDriverCollection({ aggregate: [cursor] });

    const response = await paging.search(mongoistCollection(driverCollection), 'blue', {
      limit: 1,
    });

    expect(driverCollection.aggregate).toHaveBeenCalledTimes(1);
    const [pipeline] = driverCollection.aggregate.mock.calls[0] as any[];
    expect(pipeline[0]).toEqual({ $match: { $text: { $search: 'blue' } } });
    expect(response.results).toEqual([{ _id: ids[0], score: 1 }]);
    expect(bsonUrlEncoding.decode(response.next as string)).toEqual([1, ids[0]]);
  });

  it('applies cursor options only when results are first read, as mongoist does', async () => {
    const cursor = fakeDriverCursor([{ _id: ids[0] }]);
    const driverCollection = fakeDriverCollection({ find: [cursor] });
    const collection = new MongoistLikeCollection(
      (driverCollection as unknown) as Collection<Document>
    );

    const mongoistCursor = collection
      .findAsCursor({}, { _id: 1 })
      .sort({ _id: 1 })
      .limit(5);
    expect(driverCollection.find).not.toHaveBeenCalled();

    await expect(mongoistCursor.toArray()).resolves.toEqual([{ _id: ids[0] }]);
    expect(driverCollection.find).toHaveBeenCalledWith({}, { projection: { _id: 1 } });
    expect(cursor.calls).toEqual([
      ['sort', { _id: 1 }],
      ['limit', 5],
    ]);
  });
});
