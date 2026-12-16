'use strict';

/**
 * Upload allow-list. The browser-supplied MIME type is ignored: the type is taken
 * from the file extension AND confirmed by the file's leading bytes ("magic
 * numbers"). Active content such as HTML, SVG and executables is never accepted.
 */

const SIGNATURES = {
  pdf: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-',
  png: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  jpeg: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  gif: (b) => ['GIF87a', 'GIF89a'].includes(b.subarray(0, 6).toString('latin1')),
  webp: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  zip: (b) => b[0] === 0x50 && b[1] === 0x4b && [0x03, 0x05, 0x07].includes(b[2]),
  ole: (b) => b.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])),
  rtf: (b) => b.subarray(0, 5).toString('latin1') === '{\\rtf',
  text: (b) => {
    const head = b.subarray(0, 8192);
    if (head.includes(0)) return false; // binary
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(head.length < b.length ? trimPartialUtf8(head) : head);
      return true;
    } catch {
      return false;
    }
  },
};

// Avoid failing UTF-8 validation because the 8 KB sample cut a multi-byte character.
function trimPartialUtf8(buf) {
  let end = buf.length;
  for (let i = 1; i <= 3 && end - i >= 0; i += 1) {
    const byte = buf[end - i];
    if ((byte & 0xc0) !== 0x80) {
      const needed = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;
      if (needed > i) end -= i;
      break;
    }
  }
  return buf.subarray(0, end);
}

const TYPES = {
  pdf: { mime: 'application/pdf', group: 'pdf', sig: 'pdf' },
  png: { mime: 'image/png', group: 'image', sig: 'png' },
  jpg: { mime: 'image/jpeg', group: 'image', sig: 'jpeg' },
  jpeg: { mime: 'image/jpeg', group: 'image', sig: 'jpeg' },
  gif: { mime: 'image/gif', group: 'image', sig: 'gif' },
  webp: { mime: 'image/webp', group: 'image', sig: 'webp' },
  doc: { mime: 'application/msword', group: 'document', sig: 'ole' },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', group: 'document', sig: 'zip' },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', group: 'document', sig: 'zip' },
  odt: { mime: 'application/vnd.oasis.opendocument.text', group: 'document', sig: 'zip' },
  rtf: { mime: 'application/rtf', group: 'document', sig: 'rtf' },
  xls: { mime: 'application/vnd.ms-excel', group: 'spreadsheet', sig: 'ole' },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', group: 'spreadsheet', sig: 'zip' },
  ods: { mime: 'application/vnd.oasis.opendocument.spreadsheet', group: 'spreadsheet', sig: 'zip' },
  csv: { mime: 'text/csv', group: 'spreadsheet', sig: 'text' },
  txt: { mime: 'text/plain', group: 'text', sig: 'text' },
  md: { mime: 'text/markdown', group: 'text', sig: 'text' },
  json: { mime: 'application/json', group: 'text', sig: 'text' },
  zip: { mime: 'application/zip', group: 'archive', sig: 'zip' },
};

const GROUP_MIMES = Object.values(TYPES).reduce((acc, t) => {
  acc[t.group] = [...new Set([...(acc[t.group] || []), t.mime])];
  return acc;
}, {});

const ALLOWED_EXTENSIONS = Object.keys(TYPES);

function extensionOf(name) {
  const match = /\.([a-z0-9]{1,8})$/i.exec(String(name || ''));
  return match ? match[1].toLowerCase() : '';
}

/** Returns { ext, mime, group } when the file is allowed and its content matches, else null. */
function detect(originalName, buffer) {
  const ext = extensionOf(originalName);
  const type = TYPES[ext];
  if (!type || !buffer || buffer.length === 0) return null;
  return SIGNATURES[type.sig](buffer) ? { ext, mime: type.mime, group: type.group } : null;
}

/** Make an uploaded file name safe to store and to send back in Content-Disposition. */
function sanitizeFileName(name) {
  const base = String(name || 'file')
    .normalize('NFC')
    .replace(/^.*[\\/]/, '') // strip any path
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const safe = base.replace(/^\.+/, '') || 'file';
  if (safe.length <= 150) return safe;
  const ext = extensionOf(safe);
  return `${safe.slice(0, 140)}${ext ? `.${ext}` : ''}`;
}

module.exports = { detect, sanitizeFileName, extensionOf, GROUP_MIMES, ALLOWED_EXTENSIONS, TYPES };
