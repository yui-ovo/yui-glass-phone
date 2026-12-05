import {usableBy} from './sticker-groups.js';

export function matchInlineSticker(book, snapshot, sender, description) {
  const people = [book.self, ...book.people.filter(person => !person.deletedAt)];
  const matches = people.filter(person => person.name === sender || person.account === sender);
  if (matches.length !== 1) return;
  const person = matches[0];
  const assets = snapshot.assets.filter(asset => !asset.hidden &&
    asset.description.trim() === description &&
    (person === book.self || usableBy(asset, snapshot.categories, book.id, person.id)));
  if (assets.length === 1) return assets[0];
}
