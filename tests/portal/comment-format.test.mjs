import test from 'node:test';
import assert from 'node:assert/strict';
import { commentTable, renderCommentText } from '../../scripts/portal/comment-format.mjs';
import { Element, documentFixture } from './dom-fixture.mjs';

test('renders a selected table and keeps embedded HTML as plain text', () => {
  globalThis.document = documentFixture;
  const root = new Element();
  const tableText = commentTable(4, 3);
  renderCommentText(root, tableText + '\n**Negrito**\n- <img src=x onerror=alert(1)>');
  const [table, paragraph, list] = root.children;
  const [header, body] = table.children[0].children;
  assert.equal(header.children[0].children.length, 3);
  assert.equal(body.children.length, 3);
  assert.equal(paragraph.children[0].tag, 'strong');
  assert.equal(list.children[0].children[0], '<img src=x onerror=alert(1)>');
});
