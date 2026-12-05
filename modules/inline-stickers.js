import {usableBy} from './sticker-groups.js';

import {resolveParticipant} from './inline-identity.js';

export function matchInlineSticker(book, snapshot, sender, description, personaName) {
  const person = resolveParticipant(book, sender, personaName);
  if (!person) return;
  const assets = snapshot.assets.filter(asset => !asset.hidden &&
    asset.description.trim() === description &&
    (person === book.self || usableBy(asset, snapshot.categories, book.id, person.id)));
  if (assets.length === 1) return assets[0];
}
