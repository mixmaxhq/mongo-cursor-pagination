import { BSON, ObjectId } from 'mongodb';
import bsonUrlEncoding from '../../src/utils/bsonUrlEncoding';

// Cursor tokens are decoded with this package's `bson` and the result goes straight into a query
// run by the caller's driver. bson majors can't be mixed (the other major throws BSONVersionError
// when it serializes a value), so this package's bson major must match the driver's.
describe('bson version compatibility with the mongodb driver', () => {
  it('encodes ObjectIds created by the driver', () => {
    const _id = new ObjectId('58164d86f69ab45942c6ff38');

    expect(() => bsonUrlEncoding.encode({ _id })).not.toThrow();
  });

  it('decodes cursor values that the driver can serialize', () => {
    const date = new Date('2016-10-30T19:32:35Z');
    const token = bsonUrlEncoding.encode([date, { _id: new ObjectId('58164d86f69ab45942c6ff38') }]);

    const decoded: any = bsonUrlEncoding.decode(token);

    expect(decoded[1]._id._bsontype).toEqual('ObjectId');
    expect(decoded[1]._id.toHexString()).toEqual('58164d86f69ab45942c6ff38');
    const query = { $or: [{ date: { $lt: decoded[0] } }, { _id: { $lt: decoded[1]._id } }] };
    expect(() => BSON.serialize(query)).not.toThrow();
  });
});
