export function commentTable(rows, columns) {
  const row = '| ' + Array(columns).fill(' ').join(' | ') + ' |';
  return [row, '| ' + Array(columns).fill('---').join(' | ') + ' |',
    ...Array(rows - 1).fill(row)].join('\n');
}

export function renderCommentText(root, text) {
  const lines = text.split('\n');
  const cells = line => line.trim().slice(1, -1).split('|').map(cell => cell.trim());
  const isRow = line => /^\s*\|.*\|\s*$/.test(line || '');
  const inline = (node, value) => {
    for (const part of value.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g)) {
      if (!part) continue;
      if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
        const bold = part.startsWith('**') && part.endsWith('**');
        const element = document.createElement(bold ? 'strong' : 'em');
        element.textContent = part.slice(bold ? 2 : 1, bold ? -2 : -1);
        node.append(element);
      } else node.append(document.createTextNode(part));
    }
  };
  for (let i = 0; i < lines.length; i++) {
    if (isRow(lines[i]) && isRow(lines[i + 1]) && cells(lines[i + 1]).every(cell => /^-{3,}$/.test(cell))) {
      const wrapper = document.createElement('div');
      wrapper.className = 'comment-table';
      const table = document.createElement('table');
      const header = document.createElement('thead');
      const body = document.createElement('tbody');
      const columns = cells(lines[i]).length;
      const addRow = (parent, line, tag) => {
        const row = document.createElement('tr');
        const values = cells(line);
        for (let column = 0; column < columns; column++) {
          const cell = document.createElement(tag);
          if (tag === 'th') cell.scope = 'col';
          inline(cell, values[column] || '');
          row.append(cell);
        }
        parent.append(row);
      };
      addRow(header, lines[i], 'th');
      i += 2;
      while (isRow(lines[i])) addRow(body, lines[i++], 'td');
      i--;
      table.append(header, body);
      wrapper.append(table);
      root.append(wrapper);
    } else if (lines[i].startsWith('- ')) {
      const list = document.createElement('ul');
      while (lines[i]?.startsWith('- ')) {
        const item = document.createElement('li');
        inline(item, lines[i++].slice(2));
        list.append(item);
      }
      i--;
      root.append(list);
    } else {
      const paragraph = document.createElement('p');
      inline(paragraph, lines[i]);
      root.append(paragraph);
    }
  }
}
