// Скрипты Orbit разделяют глобальную область видимости, порядок загрузки важен.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {transformSync} = require('esbuild');
const sharp = require('sharp');

const output = path.join(__dirname, 'dist');
const source = name => path.join(__dirname, 'src', name);
const read = name => fs.readFileSync(source(name), 'utf8').replace(/\r\n/g, '\n');
const scripts = names => names.map(name => read(name + '.js')).join('\n');
const assets = new Map();

function minify(code, loader) {
  const result = transformSync(code, {loader, minify:true, charset:'utf8', target:'es2022'});
  if (result.warnings.length) throw Error(result.warnings.map(w => w.text).join('\n'));
  return result.code;
}

function asset(name, suffix, data) {
  const version = createHash('sha256').update(data).digest('hex').slice(0, 16);
  const url = 'assets/' + name + '.' + version + '.' + suffix;
  assets.set(url, data);
  return url;
}

function background(name) {
  for (const ext of ['webp', 'png', 'jpg', 'jpeg', 'svg']) {
    const file = source('cards/' + name + '.' + ext);
    if (fs.existsSync(file)) return asset('images/' + name, ext, fs.readFileSync(file));
  }
  throw Error('Нет фона карточки ' + name);
}

// Поставляемая production-версия уже минифицирована и содержит лицензию.
const charts = asset('js/charts', 'min.js', fs.readFileSync(source('vendor/lightweight-charts.standalone.production.js')));
const css = asset('css/style', 'min.css', minify(read('style.css') + '\n' + read('admin.css'), 'css'));
const cards = read('trade-card.js').replace('@PROFIT@', background('profit')).replace('@LOSS@', background('loss'));
const trail = read('peak-trail.js').replace("'mountains.webp'", JSON.stringify(background('mountains')));
// Domain dictionaries share Russian source keys. Keep the bundle self-contained.
const translations = {};
for (const file of fs.readdirSync(source('locales')).sort()) {
  const lang = file.match(/\.([a-zA-Z-]+)\.json$/)?.[1];
  if (!lang) continue;
  const dictionary = translations[lang] ??= {};
  for (const [key, value] of Object.entries(JSON.parse(read('locales/' + file)))) {
    if (typeof value !== 'string' || !value || (Object.hasOwn(dictionary,key) && value !== dictionary[key]))
      throw Error('Invalid or conflicting translation in ' + file + ': ' + key);
    dictionary[key] = value;
  }
}
const app = [
  'const translations=' + JSON.stringify(translations) + ';',
  scripts(['i18n','messages','language']),
  scripts(['feed', 'core', 'stats']), cards, trail, scripts(['ui', 'accounts', 'auth', 'sync', 'telegram', 'admin-access', 'admin-operations', 'admin-system', 'admin-reviews', 'admin-finance', 'admin']),
  'const Chart=(()=>{',
  scripts(['indicators', 'chart', 'chart-height', 'chart-price-touch', 'draw']),
  'return {start,sync,reset,stale,redraw,replaceSettings,saveCH,settings:()=>CH,precision:precisionOf,loading:on=>{$("loadNote").hidden=!on},show(){full=true;sync();redraw()},leaveFull(){if(isFull())setFull(false)}};',
  '})();', read('boot.js')
].join('\n');
const script = asset('js/app', 'min.js', minify(app, 'js'));

// В шапке логотип занимает до 269 CSS-пикселей. Сохраняем запас для экранов 3×.
async function branding(name, width) {
  const png = await sharp(source('cards/' + name + '.png'))
    .resize({width, withoutEnlargement: true})
    .png({compressionLevel: 9})
    .toBuffer();
  return asset('images/' + name, 'png', png);
}

async function build() {
  const [brand, favicon] = await Promise.all([branding('brand', 810), branding('favicon', 128)]);
  const html = read('index.html').replace('@STYLE@', css).replace('@CHARTS@', charts).replace('@APP@', script)
    .replace('@BRAND@', brand)
    .replace('@FAVICON@', favicon)
    .replace(/\n[ \t]+(?=<)/g, ' ');

  for (const [url, data] of assets) {
    const file = path.join(output, url);
    fs.mkdirSync(path.dirname(file), {recursive:true});
    fs.writeFileSync(file, data);
  }
  fs.writeFileSync(path.join(output, 'index.html'), html);
  // Удаляем только файлы предыдущей сборки с версиями в имени.
  for (const dir of ['js', 'css', 'images']) {
    for (const file of fs.readdirSync(path.join(output, 'assets', dir))) {
      const url = 'assets/' + dir + '/' + file;
      if (/^(app|charts|style|profit|loss|mountains|brand|favicon)\.[0-9a-f]{16}\.(min\.(css|js)|webp|png|jpe?g|svg)$/.test(file) && !assets.has(url))
        fs.unlinkSync(path.join(output, url));
    }
  }
  console.log('dist/index.html', Buffer.byteLength(html), 'bytes,', assets.size, 'assets');
}

build().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
