import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../../assets/js/contact-fields.js', import.meta.url), 'utf8');
const context = vm.createContext({});
vm.runInContext(source, context);
const resolve = context.LiveLabsContactFields.resolve;

const record = {
  livelabsId: '901',
  owner: 'keith.laker@oracle.com',
  details: [
    ['Tech Contact Email', 'mike.matthews@oracle.com'],
    ['Support Contact Email', ''],
  ],
};

assert.deepEqual(JSON.parse(JSON.stringify(resolve(record, {items: {}}))), {
  email: 'mike.matthews@oracle.com', type: 'Technical',
});
assert.deepEqual(JSON.parse(JSON.stringify(resolve({
  livelabsId: '902', owner: 'owner@example.com',
  details: [['Support Contact Email', 'owner@example.com'], ['Tech Contact Email', 'tech@example.com']],
}))), {email: 'tech@example.com', type: 'Technical'});
assert.deepEqual(JSON.parse(JSON.stringify(resolve({
  livelabsId: '903', details: [['Support Contact Email', 'support@example.com'], ['Tech Contact Email', 'tech@example.com']],
}, {items: {'903': {email: 'api@example.com', type: 'Support'}}}))), {
  email: 'api@example.com', type: 'Support',
});
assert.equal(resolve({livelabsId: '904', details: [['Support Contact Email', 'N/A']]}, {items: {}}), null);
console.log('PASS WMS contact fallback uses exact LiveLabs ID, role priority, and owner de-duplication');
