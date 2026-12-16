import os from 'os';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Db, MongoClient } from 'mongodb';
import * as mongoistLike from './mongoistLike';

/**
 * Driver 7.8+ loads `os` with a dynamic import(), which Jest's CommonJS runtime rejects; the driver
 * then sends empty client metadata and mongod refuses the handshake. Handing the driver `os`
 * directly avoids that. @mixmaxhq/mongoist does this itself; every connection these tests open
 * goes straight to the driver (the native driver, the mongoist-shaped stand-in and mongoose), so
 * each needs it.
 */
const runtimeAdapters = { os };

async function start(): Promise<MongoMemoryServer> {
  return await MongoMemoryServer.create();
}
interface DbResponse {
  db: Db | mongoistLike.MongoistLikeDb;
  client?: MongoClient;
}

async function db(mongod: MongoMemoryServer, driver: string | null = null): Promise<DbResponse> {
  const uri = await mongod.getUri();
  if (driver === 'mongoist') {
    return {
      db: await mongoistLike.connect(uri, { runtimeAdapters }),
    };
  }
  const [client, dbName] = await Promise.all([
    MongoClient.connect(uri, { runtimeAdapters }),
    mongod.instanceInfo?.dbName,
  ]);
  return {
    db: client.db(dbName),
    client,
  };
}

export { db, start, runtimeAdapters };
