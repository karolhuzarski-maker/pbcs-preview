/* The public documents are plain Markdown files in this repository. */
const documents = Object.freeze({
  'SK-01': { title: 'Preamble', file: 'SK-01 Preamble EN.md' },
  'SK-02': { title: 'Basic Course Programme', file: 'SK-02 Basic Course Programme EN.md' }
});

function appendInline(element, value) {
  const chunks = value.split(/(\*\*[^*]+\*\*)/g);
  for (const chunk of chunks) {
    if (!chunk) continue;
    if (chunk.startsWith('**') && chunk.endsWith('**')) {
      const strong = document.createElement('strong');
      strong.textContent = chunk.slice(2, -2);
      element.append(strong);
    } else {
      element.append(document.createTextNode(chunk));
    }
  }
}

function renderMarkdown(source, container) {
  const fragment = document.createDocumentFragment();
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  let paragraph = [];
  let list = null;
  let listType = '';

  function flushParagraph() {
    if (!paragraph.length) return;
    const node = document.createElement('p');
    appendInline(node, paragraph.join(' '));
    fragment.append(node);
    paragraph = [];
  }

  function flushList() {
    if (list) fragment.append(list);
    list = null;
    listType = '';
  }

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushParagraph();
      flushList();
      continue;
    }

    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) {
      flushParagraph();
      flushList();
      const node = document.createElement(`h${heading[1].length}`);
      appendInline(node, heading[2]);
      fragment.append(node);
      continue;
    }

    if (line.startsWith('> ')) {
      flushParagraph();
      flushList();
      const node = document.createElement('blockquote');
      appendInline(node, line.slice(2));
      fragment.append(node);
      continue;
    }

    const bullet = /^-\s+(.+)$/.exec(line);
    const numbered = /^(\d+)\.\s+(.+)$/.exec(line);
    if (bullet || numbered) {
      flushParagraph();
      const type = bullet ? 'ul' : 'ol';
      if (listType !== type) {
        flushList();
        list = document.createElement(type);
        listType = type;
        if (numbered) list.start = Number(numbered[1]);
      }
      const item = document.createElement('li');
      appendInline(item, (bullet || numbered)[bullet ? 1 : 2]);
      list.append(item);
      continue;
    }

    flushList();
    paragraph.push(line);
    if (rawLine.endsWith('  ')) flushParagraph();
  }
  flushParagraph();
  flushList();
  container.replaceChildren(fragment);
}

async function loadDocument() {
  const code = new URLSearchParams(window.location.search).get('doc');
  if (code === 'SK-03') {
    window.location.replace('../#panel/materials');
    return;
  }
  const selected = Object.hasOwn(documents, code) ? documents[code] : null;
  const status = document.getElementById('document-status');
  if (!selected) {
    status.textContent = 'Choose a document from the programme page.';
    return;
  }
  document.title = `${code} · ${selected.title} | Polish Bleed Control System`;
  try {
    const response = await fetch(`./${encodeURIComponent(selected.file)}`, { cache: 'no-cache' });
    if (!response.ok) throw new Error('Document unavailable');
    const source = await response.text();
    if (!source.startsWith(`# ${selected.title}\n`)) throw new Error('Unexpected document content');
    renderMarkdown(source, document.getElementById('document-content'));
    document.getElementById('document-code').textContent = code;
    document.getElementById('document-content').hidden = false;
    status.hidden = true;
  } catch (error) {
    status.textContent = 'The document could not be loaded. Please try again later.';
  }
}

loadDocument();
