import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pointLinks, phoneFromLinks, telUrl, driveToUrl } from '../plugin/lib/links.ts';

test('every point gets a Drive To link to its coordinates', () => {
    const links = pointLinks({ id: 'p1', lat: 36.123456789, lng: -119.5 });
    assert.equal(links.length, 1);
    assert.deepEqual(links[0], {
        uid: 'p1-drive-to',
        relation: 'r-u',
        mime: 'text/html',
        url: 'https://www.google.com/maps/dir/?api=1&destination=36.123457,-119.500000',
        remarks: 'Drive To',
    });
});

test('a phone number adds a Call link', () => {
    const links = pointLinks({ id: 'p1', lat: 1, lng: 2, phone: '(555) 444-6666' });
    assert.equal(links.length, 2);
    assert.equal(links[1].remarks, 'Call');
    assert.equal(links[1].url, 'tel:+15554446666');
    assert.equal(links[1].relation, 'r-u');
});

test('phone numbers become tel: URLs', () => {
    assert.equal(telUrl(''), '');
    assert.equal(telUrl('  -  '), '');
    assert.equal(telUrl('555-444-6666'), 'tel:+15554446666');
    assert.equal(telUrl('1 555 444 6666'), 'tel:+15554446666');
    assert.equal(telUrl('+44 20 7946 0000'), 'tel:+442079460000');
    assert.equal(telUrl('911'), 'tel:911');
});

test('editing keeps other links and replaces the old Drive To / Call links', () => {
    const existing = [
        { uid: 'x', relation: 'r-u', mime: 'text/html', url: 'https://example.com', remarks: 'Site' },
        { uid: 'old-drive', relation: 'r-u', mime: 'text/html', url: driveToUrl(1, 2), remarks: 'Drive To' },
        { uid: 'old-call', relation: 'r-u', mime: 'text/html', url: 'tel:+15550000000', remarks: 'Call' },
    ];
    const links = pointLinks({ id: 'p1', lat: 3, lng: 4, phone: '', existing });
    assert.equal(links.length, 2);
    assert.equal(links[0].uid, 'x');
    assert.equal(links[1].uid, 'old-drive');
    assert.equal(links[1].url, driveToUrl(3, 4));

    const withPhone = pointLinks({ id: 'p1', lat: 3, lng: 4, phone: '+15551112222', existing });
    assert.equal(withPhone[2].uid, 'old-call');
    assert.equal(withPhone[2].url, 'tel:+15551112222');
});

test('the phone field is filled from an existing Call link', () => {
    assert.equal(phoneFromLinks(undefined), '');
    assert.equal(phoneFromLinks([{ url: 'https://example.com', remarks: 'Call' }]), '');
    assert.equal(phoneFromLinks([{ url: 'tel:+15554446666', remarks: 'Call' }]), '+15554446666');
});
