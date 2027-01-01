// Compile a second copy with distinct, valid MJML attribute values. Turning
// these values into slots after compilation keeps CSS, Outlook tables and MJML
// in sync without compiling user input or parsing HTML in the editor.
const probes = {
  background: '#ab0101', color: '#ab0102', headingColor: '#ab0103',
  accent: '#ab0104', ink: '#ab0105', font: 'WorkbenchFont', align: 'right',
  size: '57px', headingSize: '59px', lineHeight: '1.937',
  radius: '43px', thickness: '41px', height: '97px',
  padding: '73px 37px 79px', halfGap: '17px',
};
const slot = key => 'WB_STYLE_' + key + '_END';
const keys = { 'Two columns': 'columns', 'Link bar': 'links' };

function probe(type, source) {
  const button = type === 'button';
  return source
    .replace(/<mj-section [^>]+>/, tag => tag.replace(/background-color="[^"]+"/, 'background-color="' + probes.background + '"')
      .replace(/padding="[^"]+"/, 'padding="' + probes.padding + '"'))
    .replace(/<mj-text [^>]+>[\s\S]*?<\/mj-text>/g, text => {
      if (text.includes('<img ')) return text.replace(/border-radius:\d+px/, 'border-radius:' + probes.radius);
      const heading = /<(h[1-3]|strong)\b/.test(text);
      let result = text.replace(/align="[^"]+"/, 'align="' + probes.align + '"')
        .replace(/font-family="[^"]+"/, 'font-family="' + probes.font + '"');
      if (!heading || type === 'heading') result = result.replace(/line-height="[^"]+"/, 'line-height="' + probes.lineHeight + '"');
      if (!heading || type !== 'quote') result = result.replace(/font-size="[^"]+"/, 'font-size="' + (heading ? probes.headingSize : probes.size) + '"');
      if (!text.includes('<a ')) result = result.replace(/color="#\w+"/, 'color="' + (heading ? probes.headingColor : probes.color) + '"');
      return result;
    })
    .replace(/<mj-button [^>]+>/g, tag => {
      let result = tag.replace(/align="[^"]+"/, 'align="' + probes.align + '"')
        .replace(/font-family="[^"]+"/, 'font-family="' + probes.font + '"')
        .replace(/border-radius="[^"]+"/, 'border-radius="' + probes.radius + '"');
      if (button) result = result.replace(/font-size="[^"]+"/, 'font-size="' + probes.size + '"');
      return result;
    })
    .replaceAll('#bada55', probes.accent).replaceAll('#feedcb', probes.ink)
    .replace(/<mj-divider [^>]+>/, tag => tag.replace('1px', probes.thickness).replace('#dee1e8', probes.color))
    .replace(/<mj-spacer [^>]+>/, tag => tag.replace('24px', probes.height))
    .replaceAll('padding="10px 10px"', 'padding="10px ' + probes.halfGap + '"');
}

function mark(part, type, width, html) {
  for (const [key, value] of Object.entries(probes)) part = part.replaceAll(value, slot(key));
  const inner = width - 2 * 37; // horizontal padding used by the probe
  if (type !== 'columns') {
    // Includes both VML divider widths and the Outlook column width.
    return part.replaceAll(inner + 'px', slot('inner') + 'px')
      .replace(/<img width="540"/g, '<img width="' + slot('imageWidth') + '"');
  }
  let column = 0, image = 0, percent = 0, row = 0;
  const side = i => i ? 'right' : 'left';
  const unit = html ? /mj-column-per-50/g : /width="50%"/g;
  const rows = html ? /^ +<tr>\s*<td\s+align="[^"]+" style="font-size:0px;[\s\S]*?<\/td>\s*<\/tr>\n *\n/gm
    : /^ +<mj-text [^>]+>[\s\S]*?<\/mj-text>\n/gm;
  part = part.replace(unit, token => token.replace('50', slot(side(percent++) + 'Percent')))
    .replaceAll('width:' + inner / 2 + 'px', () => 'width:' + slot(side(column++) + 'Width') + 'px')
    .replace(/<img width="262"/g, () => '<img width="' + slot(side(image++) + 'Image') + '"')
    .replace(rows, text => 'WB_ROW_' + row++ + '_START' + text + 'WB_ROW_END');
  if (row !== 8 || image !== 2 || percent !== 2 || (html && column !== 2)) {
    throw new Error('Review the compiled two-column structure before changing its styles.');
  }
  return part;
}

export async function buildBlocks(pack, compile) {
  const { fields, sections, mjml } = pack;
  const names = sections.map(name => keys[name] || name.toLowerCase());
  const parts = mjml.map((part, i) => i >= 2 && i < mjml.length - 1 ? probe(names[i - 1], part) : part);
  const marker = '<mj-raw>WB_SPLIT</mj-raw>';
  const source = parts.join(marker);
  const normal = (await compile(source)).split('WB_SPLIT');
  const wide = (await compile(source.replace('<mj-body width="600px"', '<mj-body width="640px"'))).split('WB_SPLIT');
  pack.blocks = {};
  for (const [n, name] of sections.entries()) {
    if (!n) continue;
    const type = names[n];
    const local = fields.filter(f => f.section === n);
    const remap = part => part.replace(/WB_FIELD_(\d+)_END/g, (_, i) => 'WB_FIELD_' + local.indexOf(fields[i]) + '_END');
    pack.blocks[type] = {
      name, fields: local,
      html: mark(remap(normal[n + 1]), type, 600, true),
      wide: mark(remap(wide[n + 1]), type, 640, true),
      mjml: mark(remap(parts[n + 1]), type, 600, false),
    };
  }
  // Start with just the protected footer and no unused media queries.
  pack.fields = fields.filter(f => f.section <= 0);
  pack.fields[0].raw = pack.fields[1].raw = '';
  pack.sections = sections.slice(0, 1);
  pack.mjml = [mjml[0], mjml[1], mjml.at(-1)];
  pack.html = (await compile(pack.mjml.join(marker))).split('WB_SPLIT');
}
