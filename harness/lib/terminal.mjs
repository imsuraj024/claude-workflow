// Screen rules: plain text, 78 columns, color only on a terminal without NO_COLOR.

const WORDS = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];

export function useColor(stream = process.stdout, env = process.env) {
  return Boolean(stream && stream.isTTY) && !env.NO_COLOR;
}

// The accent: bold plus blue, used only for the "need you" heading.
export function accent(text, color) {
  return color ? `\x1b[1;34m${text}\x1b[0m` : text;
}

export function needsHeading(n) {
  if (n === 0) return 'Nothing needs you';
  if (n === 1) return 'One thing needs you';
  const count = n < 10 ? WORDS[n] : String(n);
  return `${count} things need you`;
}

// A command as one line a person can read or paste; used for display only.
export function shellQuote(argv) {
  return argv.map((a) => (/^[\w@%+=:,./{}-]+$/.test(a) ? a : `'${a.replaceAll("'", "'\\''")}'`)).join(' ');
}

// Wrap text to width. The first line starts with `first`, later lines with `rest`.
export function wrap(text, width, first = '', rest = first) {
  const lines = [];
  let line = first;
  let fresh = true;
  const next = () => {
    lines.push(line);
    line = rest;
    fresh = true;
  };
  for (let w of String(text).split(/\s+/).filter(Boolean)) {
    if (!fresh && line.length + 1 + w.length > width) next();
    // A word longer than the whole line is split rather than allowed to overflow.
    while (line.length + w.length > width && line.length < width) {
      const room = width - line.length;
      line += w.slice(0, room);
      w = w.slice(room);
      next();
    }
    line += (fresh ? '' : ' ') + w;
    fresh = false;
  }
  lines.push(line);
  return lines;
}
