(() => {
  'use strict';

  const normalizeLabel = value => String(value || '').toLocaleLowerCase().replace(/[^a-z0-9]/g, '');
  const pairs = value => {
    if (value instanceof Map) return new Map([...value].map(([key, entry]) => [normalizeLabel(key), entry]));
    if (Array.isArray(value)) return new Map(value
      .filter(pair => Array.isArray(pair) && pair.length > 1)
      .map(([key, entry]) => [normalizeLabel(key), entry]));
    return new Map();
  };
  const emailValue = value => {
    const matches = String(value ?? '').match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/ig) || [];
    const unique = [...new Set(matches.map(email => email.trim().toLocaleLowerCase()))];
    return unique.length === 1 ? matches[0].trim() : '';
  };
  const getValue = (record, fields, labels) => {
    for (const source of [record?.details, record?.values]) {
      const values = pairs(source);
      for (const label of labels) {
        const value = emailValue(values.get(normalizeLabel(label)));
        if (value) return {email: value, type: fields};
      }
    }
    return null;
  };
  const resolve = (record, contactPayload) => {
    const id = String(record?.livelabsId ?? record?.id ?? '').trim();
    const owner = emailValue(record?.owner)
      || getValue(record, 'Author', ['Author Email', 'Workshop Owner Email', 'Owner Email'])?.email
      || '';
    const isDistinct = contact => contact?.email && contact.email.toLocaleLowerCase() !== owner.toLocaleLowerCase();
    const supplemental = contactPayload?.items?.[id];
    const supplementalContact = supplemental && {
      email: emailValue(supplemental.email),
      type: String(supplemental.type || 'Contact').trim() || 'Contact',
    };
    if (isDistinct(supplementalContact)) return supplementalContact;

    const sourceContacts = [
      getValue(record, 'Support', ['Support Contact Email', 'Support Email']),
      getValue(record, 'Technical', ['Tech Contact Email', 'Technical Contact Email', 'Technical Email']),
      getValue(record, 'Manager', ['Manager Contact Email', 'Manager Email']),
      getValue(record, 'Other', ['Other Contact Email', 'Contact Email']),
    ];
    return sourceContacts.find(isDistinct) || null;
  };

  globalThis.LiveLabsContactFields = Object.freeze({resolve});
})();
