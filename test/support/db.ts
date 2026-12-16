import os from 'os';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Db, MongoClient } from 'mongodb';
import mongoist from '@mixmaxhq/mongoist';

/**
 * Driver 7.8+ loads `os` with a dynamic import(), which Jest's CommonJS runtime rejects; the driver
 * then sends empty client metadata and mongod refuses the handshake. Handing the driver `os`
 * directly avoids that. @mixmaxhq/mongoist does this itself, so only direct driver connections
 * (the native driver and mongoose) need it.
 */
const runtimeAdapters = { os };

async function start(): Promise<MongoMemoryServer> {
  return await MongoMemoryServer.create();
}
interface DbResponse {
  db: Db;
  client?: MongoClient;
}

async function db(mongod: MongoMemoryServer, driver: string | null = null): Promise<DbResponse> {
  const uri = await mongod.getUri();
  if (driver === 'mongoist') {
    return {
      db: await mongoist(uri),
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
