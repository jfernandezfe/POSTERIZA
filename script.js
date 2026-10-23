'use strict';

// Configurable resource limits. Uploaded images never leave the browser.
const LIMITS = Object.freeze({ maxFileMB: 20, maxSourcePixels: 40000000, maxWorkingPixels: 20000000, maxWorkingSide: 6000, printDPI: 120 });
const PAPERS = { A4: [210, 297], A3: [297, 420], Carta: [215.9, 279.4] };
// Busca un elemento HTML por su identificador.
const $ = id => document.getElementById(id);
const state = { image: null, url: null, name: '', originalWidth: 0, originalHeight: 0, n: 3, selected: 0, busy: false, loadVersion: 0 };
// Formatea números con convenciones regionales españolas.
const format = value => value.toLocaleString('es-ES', { maximumFractionDigits: 1 });
// Espera al siguiente fotograma antes de continuar el procesamiento.
const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
// Muestra un mensaje de estado y aplica el estilo de error si corresponde.
function notify(message, error = false) { $('status').textContent = message; $('status').classList.toggle('error', error); }
// Actualiza la disponibilidad de controles según el estado de la imagen.
function syncImageControls() {
  const ready = !!state.image && state.image.width > 0 && state.image.height > 0;
  $('download').disabled = !ready || state.busy;
  $('zoom').disabled = !ready;
  $('empty').hidden = ready;
  $('poster-preview').hidden = !ready;
}

// One physical coordinate system, in millimetres, for assembly, preview and PDF.
// Calcula las dimensiones del póster, las hojas y la imagen a partir de los ajustes.
function geometry() {
  const [pw, ph] = PAPERS[$('paper').value];
  const margin = Number($('margin').value);
  const overlap = state.n === 1 ? 0 : Number($('overlap').value);
  const uw = pw - 2 * margin, uh = ph - 2 * margin;
  const width = state.n * uw - (state.n - 1) * overlap;
  const height = state.n * uh - (state.n - 1) * overlap;
  const g = { pw, ph, margin, overlap, uw, uh, width, height, stepX: uw - overlap, stepY: uh - overlap, n: state.n, paper: $('paper').value };
  if (state.image) {
    const iw = state.image.width, ih = state.image.height;
    const scale = ($('fit').value === 'cover' ? Math.max : Math.min)(width / iw, height / ih);
    g.imageWidth = iw * scale; g.imageHeight = ih * scale;
    g.imageX = (width - g.imageWidth) / 2; g.imageY = (height - g.imageHeight) / 2;
    g.dpi = 25.4 / scale;
  }
  return g;
}
// Libera la imagen actual, sus recursos gráficos y su URL temporal.
function releaseImage() {
  if (state.image && typeof state.image.close === 'function') state.image.close();
  if (state.image instanceof HTMLCanvasElement) { state.image.width = 0; state.image.height = 0; }
  state.image = null;
  if (state.url) URL.revokeObjectURL(state.url);
  state.url = null;
  $('thumbnail').removeAttribute('src');
}
// Decodifica un archivo de imagen usando el decodificador disponible en el navegador.
async function decodeImage(file, url) {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (_) { /* Some browsers need the HTML image decoder instead. */ }
  }
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('El archivo no contiene una imagen válida.'));
    image.src = url;
  });
}
// Valida, procesa y carga la imagen elegida por la persona usuaria.
async function loadFile(file) {
  if (!file || state.busy) return;
  const version = ++state.loadVersion;
  const supportedType = ['image/jpeg', 'image/png', 'image/webp'].includes(file.type);
  const supportedExtension = /\.(jpe?g|png|webp)$/i.test(file.name);
  if (!supportedType && !(file.type === '' && supportedExtension)) { notify('Elige una imagen JPG, PNG o WebP válida.', true); return; }
  if (!file.size || file.size > LIMITS.maxFileMB * 1024 * 1024) { notify(`La imagen debe pesar entre 1 byte y ${LIMITS.maxFileMB} MB.`, true); return; }
  let decoded = null, working = null;
  const url = URL.createObjectURL(file);
  notify('Preparando tu imagen…');
  try {
    decoded = await decodeImage(file, url);
    if (version !== state.loadVersion) return;
    const width = decoded.width || decoded.naturalWidth, height = decoded.height || decoded.naturalHeight;
    if (!width || !height || width * height > LIMITS.maxSourcePixels) throw new Error('La imagen supera los 40 megapíxeles o no se puede procesar. Redúcela antes de subirla.');
    const factor = Math.min(1, LIMITS.maxWorkingSide / Math.max(width, height), Math.sqrt(LIMITS.maxWorkingPixels / (width * height)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * factor)); canvas.height = Math.max(1, Math.round(height * factor));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Tu navegador no permite procesar esta imagen.');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(decoded, 0, 0, canvas.width, canvas.height);
    working = canvas;
    releaseImage();
    state.image = working; working = null; state.url = url; state.name = file.name;
    state.originalWidth = width; state.originalHeight = height; state.selected = 0;
    $('thumbnail').src = url; $('filename').textContent = file.name;
    $('metadata').textContent = `${width} × ${height} px · ${format(file.size / 1048576)} MB${factor < 1 ? ' · optimizada para controlar la memoria' : ''}`;
    $('image-info').hidden = false; $('dropzone').hidden = true;
    syncImageControls();
    if (update()) notify('Imagen lista. Ajusta tu póster y descarga el PDF.');
  } catch (error) {
    if (version === state.loadVersion) notify(error.message || 'No se pudo abrir la imagen. Prueba con otro archivo.', true);
  } finally {
    if (decoded && typeof decoded.close === 'function') decoded.close();
    if (state.url !== url) URL.revokeObjectURL(url);
    if (working) { working.width = 0; working.height = 0; }
    $('file').value = '';
  }
}
// Elimina la imagen cargada y restablece la interfaz.
function removeImage() {
  if (state.busy) return;
  ++state.loadVersion;
  if (state.image instanceof HTMLCanvasElement) { state.image.width = 0; state.image.height = 0; }
  releaseImage();
  $('image-info').hidden = true; $('dropzone').hidden = false; $('single-page').hidden = true;
  $('page-picker').replaceChildren();
  for (const id of ['poster-preview', 'page-preview', 'zoom-canvas']) { $(id).width = 1; $(id).height = 1; }
  update(); notify('Imagen eliminada. Puedes elegir otra.');
}
// Dibuja la imagen completa en el contexto y la posición calculados.
function drawGlobalImage(ctx, g) {
  ctx.drawImage(state.image, g.imageX, g.imageY, g.imageWidth, g.imageHeight);
}
// Ajusta la resolución del lienzo y devuelve la escala aplicada.
function sizeCanvas(canvas, width, height, maxSide) {
  const scale = maxSide / Math.max(width, height);
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  return [canvas.width / width, canvas.height / height];
}
// Dibuja una vista general del póster con la cuadrícula y sus números.
function drawPoster(canvas, g, maxSide = 1000) {
  const [sx, sy] = sizeCanvas(canvas, g.width, g.height, maxSide);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(sx, 0, 0, sy, 0, 0);
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, g.width, g.height);
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, g.width, g.height); ctx.clip(); drawGlobalImage(ctx, g); ctx.restore();
  for (let i = 0; i < g.n * g.n; i++) {
    const x = i % g.n * g.stepX, y = Math.floor(i / g.n) * g.stepY;
    ctx.strokeStyle = i === state.selected ? '#1765f5' : '#ffffff';
    ctx.lineWidth = Math.max(0.8, g.width / 700);
    ctx.strokeRect(x + .4, y + .4, g.uw - .8, g.uh - .8);
    if (g.overlap && (i % g.n || i >= g.n)) {
      ctx.save(); ctx.fillStyle = '#1765f516';
      if (i % g.n) ctx.fillRect(x, y, g.overlap, g.uh);
      if (i >= g.n) ctx.fillRect(x, y, g.uw, g.overlap);
      ctx.restore();
    }
    const labelSize = Math.max(7, g.width / 45);
    ctx.fillStyle = '#fffffff0'; ctx.fillRect(x + g.uw - labelSize - 3, y + g.uh - labelSize - 3, labelSize, labelSize);
    ctx.fillStyle = '#14213d'; ctx.font = `600 ${labelSize * .57}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1), x + g.uw - labelSize / 2 - 3, y + g.uh - labelSize / 2 - 3);
  }
}
// Every page samples the same scaled image, with an origin that advances by
// useful paper area minus overlap. Clipping does not rescale individual tiles.
// Dibuja en el lienzo una hoja del póster con márgenes, marcas y numeración.
function drawPage(canvas, g, index, maxSide) {
  const [sx, sy] = sizeCanvas(canvas, g.pw, g.ph, maxSide);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(sx, 0, 0, sy, 0, 0);
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, g.pw, g.ph);
  const x = index % g.n * g.stepX, y = Math.floor(index / g.n) * g.stepY;
  ctx.save(); ctx.beginPath(); ctx.rect(g.margin, g.margin, g.uw, g.uh); ctx.clip();
  ctx.translate(g.margin - x, g.margin - y); drawGlobalImage(ctx, g); ctx.restore();
  // Crop marks live entirely outside the image area, never on the artwork.
  if (g.margin >= 5) {
    ctx.strokeStyle = '#7b8491'; ctx.lineWidth = .15;
    const gap = 1, length = Math.min(3, g.margin - 1.5);
    for (const cx of [g.margin, g.pw - g.margin]) for (const cy of [g.margin, g.ph - g.margin]) {
      const dx = cx === g.margin ? -1 : 1, dy = cy === g.margin ? -1 : 1;
      ctx.beginPath(); ctx.moveTo(cx + dx * gap, cy); ctx.lineTo(cx + dx * (gap + length), cy);
      ctx.moveTo(cx, cy + dy * gap); ctx.lineTo(cx, cy + dy * (gap + length)); ctx.stroke();
    }
  }
  const label = `${index + 1} / ${g.n * g.n}`;
  ctx.font = '2.8px sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  if (g.margin > 0) {
    ctx.fillStyle = '#566176'; ctx.fillText(label, g.pw - g.margin, g.ph - g.margin / 2);
  } else {
    // Zero-margin printing has no free exterior space: only this small label overlays the image.
    ctx.fillStyle = '#ffffffeb'; ctx.fillRect(g.pw - 18, g.ph - 7, 16, 5);
    ctx.fillStyle = '#14213d'; ctx.fillText(label, g.pw - 3, g.ph - 4.5);
  }
}
// Selecciona una hoja y actualiza sus vistas previa y de detalle.
function selectPage(index) {
  state.selected = index;
  const g = geometry();
  drawPoster($('poster-preview'), g);
  drawPage($('page-preview'), g, index, 420);
  $('single-page').hidden = false;
  $('single-label').textContent = `Hoja ${index + 1} · fila ${Math.floor(index / g.n) + 1}, columna ${index % g.n + 1}`;
  [...$('page-picker').children].forEach((button, i) => { button.classList.toggle('active', i === index); button.setAttribute('aria-pressed', i === index); });
}
// Sincroniza resúmenes, controles, cuadrícula y vistas previas con los ajustes.
function update() {
  // Download readiness must not depend on successful preview rendering.
  syncImageControls();
  const g = geometry();
  $('poster-size').textContent = `${format(g.width / 10)} × ${format(g.height / 10)} cm`;
  $('summary-detail').textContent = `${g.n} filas × ${g.n} columnas · ${g.n * g.n} hojas ${g.paper} · ${g.overlap} mm compartidos`;
  $('page-count').textContent = `${g.n * g.n} hojas${$('cover').checked ? ' + portada' : ''}`;
  $('assembly-summary').textContent = `${g.paper} (${format(g.pw)} × ${format(g.ph)} mm) · ${g.n * g.n} hojas · ${g.n} × ${g.n} · ${format(g.width / 10)} × ${format(g.height / 10)} cm · solapamiento ${g.overlap} mm. Numeración: 1–${g.n * g.n}, por filas.`;
  $('crop-instruction').textContent = g.margin ? 'Recorta los cuatro márgenes por el límite del área imprimible. Las marcas exteriores ayudan a localizarlo; conserva las bandas blancas interiores del modo Imagen completa.' : 'Sin márgenes: no recortes la imagen. No se incluyen marcas de corte; la numeración ocupa una pequeña esquina.';
  $('overlap-instruction').textContent = g.overlap ? `Superpone ${g.overlap} mm los bordes de las imágenes adyacentes, sin recortar la franja compartida; alinea las mismas formas. No sumes esa franja dos veces.` : 'Junta los bordes de las imágenes sin superponerlos. No hay franjas compartidas.';
  if (g.margin === 0) $('assembly-summary').textContent += ' Sin márgenes ni marcas de corte; no recortes la imagen. La numeración ocupa una pequeña esquina de la imagen.';
  $('margin-warning').hidden = g.margin >= 10;
  $('overlap').disabled = g.n === 1 || state.busy;
  $('download').disabled = !state.image || state.busy;
  $('zoom').disabled = !state.image;
  $('empty').hidden = !!state.image; $('poster-preview').hidden = !state.image;
  $('resolution').textContent = state.image ? `Resolución efectiva de la imagen: ${Math.round(g.dpi)} ppp. PDF rasterizado a ${LIMITS.printDPI} ppp.${g.dpi < 120 ? ' Para este tamaño recomendamos una imagen de mayor resolución.' : ''}${$('fit').value === 'contain' ? ' Se conserva toda la imagen; pueden aparecer bandas blancas.' : 'Se llenará toda el área útil recortando los bordes sobrantes.'}` : 'Carga una imagen para consultar su resolución efectiva.';
  for (const button of $('grid-options').children) { const active = Number(button.dataset.n) === g.n; button.classList.toggle('active', active); button.setAttribute('aria-pressed', active); }
  if (state.image) {
    state.selected = Math.min(state.selected, g.n * g.n - 1);
    $('page-picker').replaceChildren();
    for (let i = 0; i < g.n * g.n; i++) {
      const button = document.createElement('button'); button.textContent = i + 1;
      button.title = `Ver hoja ${i + 1}`; button.setAttribute('aria-label', `Ver hoja ${i + 1}`);
      button.addEventListener('click', () => selectPage(i)); $('page-picker').append(button);
    }
    try { selectPage(state.selected); }
    catch (error) {
      $('poster-preview').hidden = true;
      $('empty').hidden = false;
      $('single-page').hidden = true;
      notify('La imagen está cargada, pero no se pudo dibujar la vista previa. Puedes intentar descargar el PDF o cambiar la imagen.', true);
      return false;
    }
  }
  return true;
}
// Crea la portada del PDF con una miniatura y las instrucciones de montaje.
function drawCover(canvas, g, maxSide) {
  const [sx, sy] = sizeCanvas(canvas, g.pw, g.ph, maxSide);
  const ctx = canvas.getContext('2d'); ctx.setTransform(sx, 0, 0, sy, 0, 0);
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, g.pw, g.ph);
  ctx.fillStyle = '#1765f5';
  for (let i = 0; i < 4; i++) ctx.fillRect(15 + i % 2 * 4, 16 + Math.floor(i / 2) * 4, 3, 3);
  ctx.fillStyle = '#14213d'; ctx.font = 'bold 8px sans-serif'; ctx.fillText('Posteriza', 27, 23);
  ctx.font = '4px sans-serif'; ctx.fillText('Tu póster · Guía de montaje (no forma parte de la cuadrícula)', 15, 34);
  const thumb = document.createElement('canvas'); drawPoster(thumb, g, 1200);
  const availableW = g.pw - 30, availableH = g.ph * .43;
  const factor = Math.min(availableW / g.width, availableH / g.height);
  const tw = g.width * factor, th = g.height * factor;
  ctx.drawImage(thumb, (g.pw - tw) / 2, 42, tw, th); thumb.width = 0; thumb.height = 0;
  let y = 42 + th + 12;
  ctx.fillStyle = '#14213d'; ctx.font = 'bold 4.5px sans-serif';
  ctx.fillText(`${format(g.width / 10)} × ${format(g.height / 10)} cm · ${g.n * g.n} hojas ${g.paper} · ${g.n} × ${g.n}`, 15, y); y += 8;
  ctx.font = '3.5px sans-serif';
  const lines = [
    `Papel: ${format(g.pw)} × ${format(g.ph)} mm. Márgenes: ${g.margin} mm.`,
    `Solapamiento efectivo: ${g.overlap} mm. Orden: izquierda a derecha, por filas.`,
    '1. Imprime al 100 %, sin ajustar a página y con el papel indicado.',
    g.margin ? '2. Recorta los márgenes por el límite de imagen, usando las marcas.' : '2. Sin márgenes: no recortes la imagen. Numeración en la esquina.',
    '3. Sigue los números de las hojas. Esta portada no cuenta en el póster.',
    g.overlap ? `4. Superpone ${g.overlap} mm, alineando las formas repetidas, sin cortarlas.` : '4. Junta los bordes sin superponer ni recortar las imágenes.',
    '5. Une las hojas con cinta adhesiva por detrás.',
    'La miniatura incluye el esquema de hojas; el azul es solo de referencia.'
  ];
  for (const line of lines) { ctx.fillText(line, 15, y, g.pw - 30); y += 7; }
}
// Convierte el contenido de un lienzo en bytes JPEG para el PDF.
function canvasJPEG(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob(async blob => {
    if (!blob) { reject(new Error('No se pudo convertir una página. Reduce el tamaño de la imagen.')); return; }
    try { resolve(new Uint8Array(await blob.arrayBuffer())); } catch (error) { reject(error); }
  }, 'image/jpeg', .95));
}
// Inicia la descarga local de un archivo y libera su URL temporal.
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a'); link.href = url; link.download = filename;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
// Genera el PDF hoja por hoja, muestra el progreso e inicia su descarga.
async function generatePDF() {
  if (!state.image || state.busy) return;
  state.busy = true;
  const g = geometry(), cover = $('cover').checked;
  const controls = [...document.querySelectorAll('.settings-panel button, .settings-panel select, .settings-panel input, #choose, #change, #remove, #hero-upload')];
  controls.forEach(control => { control.disabled = true; });
  $('download').disabled = true; $('progress').hidden = false; $('progress').value = 0;
  const canvas = document.createElement('canvas');
  try {
    const pdf = new PosterPDF();
    const total = g.n * g.n + Number(cover);
    const maxSide = Math.ceil(Math.max(g.pw, g.ph) / 25.4 * LIMITS.printDPI);
    for (let i = 0; i < total; i++) {
      notify(`Generando ${i + 1} de ${total} ${i === 0 && cover ? '(portada)' : '(hojas)'}…`);
      await nextFrame();
      if (cover && i === 0) drawCover(canvas, g, maxSide);
      else drawPage(canvas, g, i - Number(cover), maxSide);
      pdf.addPage(await canvasJPEG(canvas), canvas.width, canvas.height, g.pw, g.ph);
      $('progress').value = (i + 1) / total * 100;
    }
    downloadBlob(pdf.toBlob(), `posteriza-poster-${g.n}x${g.n}.pdf`);
    notify(`PDF creado: ${g.n * g.n} páginas de póster${cover ? ' y una portada independiente' : ''}. Descarga iniciada. Imprime al 100 %.`);
  } catch (error) { notify(`No pudimos crear el PDF. ${error.message || 'Prueba con una imagen más pequeña.'} Puedes volver a intentarlo.`, true); }
  finally {
    canvas.width = 0; canvas.height = 0; state.busy = false;
    controls.forEach(control => { control.disabled = false; });
    $('progress').hidden = true; update();
  }
}

// Local SVG artwork avoids external image requests. These are clearly marked examples.
// Genera una ilustración SVG de demostración con la paleta indicada.
function scene(type = 0) {
  const palettes = [ ['#e9d9bf','#7e9ba3','#36555a','#213d40'], ['#f8d9b4','#d79b72','#b26a53','#75504a'], ['#e1e8d9','#8aa88c','#4d7862','#254e44'] ];
  const [sky, far, middle, front] = palettes[type];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 750"><defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="${sky}"/><stop offset="1" stop-color="#f6ead7"/></linearGradient><linearGradient id="w" x2="0" y2="1"><stop stop-color="${middle}"/><stop offset="1" stop-color="${front}"/></linearGradient><filter id="grain"><feTurbulence type="fractalNoise" baseFrequency=".7" numOctaves="3" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="linear" slope=".075"/></feComponentTransfer><feBlend in="SourceGraphic" mode="multiply"/></filter></defs><g filter="url(#grain)"><path fill="url(#s)" d="M0 0h900v750H0z"/><circle cx="680" cy="153" r="61" fill="#fff2d6"/><path fill="${far}" d="M0 410 165 173 285 318 447 105 608 343 736 233 900 397V750H0z"/><path fill="#f5f0df" opacity=".7" d="m447 105-98 144 66-29 34 20 28-28 45 28zM165 173l-57 82 43-13 27 27 32-21z"/><path fill="${middle}" d="M0 409 130 345 258 453 401 338 562 460 755 332 900 408v342H0z"/><path fill="url(#w)" d="M0 505q260-73 470-1t430-5v251H0z"/><path fill="#b9caca" opacity=".22" d="M194 539h509l-75 11H276zm56 41h371l-21 9H290zm96 38h220l-22 7H350z"/><path fill="${front}" d="M0 409q95 58 152 193l106 148H0zM900 365q-113 44-173 204l-43 181h216z"/><g fill="${front}"><path d="m43 288-32 93h21l-29 66h29l-32 64h85l-30-64h23l-27-66h20zM828 225l-37 116h22l-34 72h26l-32 83h112l-41-83h27l-29-72h21zM113 366l-25 82h18l-25 56h71l-24-56h16zM773 350l-24 74h16l-24 67h76l-25-67h18z"/></g></g></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
// Construye una cuadrícula demostrativa de la imagen recibida.
function makeDemo(element, n, image) {
  element.style.setProperty('--n', n);
  for (let i = 0; i < n * n; i++) {
    const tile = document.createElement('div'); tile.className = 'demo-tile';
    tile.style.backgroundImage = `url("${image}")`;
    tile.style.backgroundPosition = `${i % n / (n - 1) * 100}% ${Math.floor(i / n) / (n - 1) * 100}%`;
    const label = document.createElement('span'); label.textContent = i + 1; tile.append(label); element.append(tile);
  }
}
for (let n = 1; n <= 10; n++) {
  const button = document.createElement('button'); button.className = 'grid-option'; button.dataset.n = n;
  button.setAttribute('aria-label', `${n} por ${n}, ${n * n} ${n === 1 ? 'página' : 'páginas'}`);
  button.innerHTML = `<span class="mini-grid" style="--n:${n}" aria-hidden="true">${'<i></i>'.repeat(n * n)}</span><strong>${n} × ${n}</strong><small>${n * n} ${n === 1 ? 'página' : 'páginas'}</small>`;
  button.addEventListener('click', () => { state.n = n; state.selected = 0; update(); }); $('grid-options').append(button);
}
makeDemo($('hero-grid'), 3, scene());
['Un paisaje que inspira', 'La calma del atardecer', 'Un rincón de naturaleza'].forEach((title, i) => {
  const article = document.createElement('article'); article.className = 'example-card';
  article.innerHTML = `<div class="example-scene"><img class="example-original" alt="Ilustración de paisaje completa"><div class="demo-grid" aria-label="Ejemplo de páginas divididas"></div></div><div class="example-info"><div><h3>${title}</h3><small>Ilustración demostrativa · ${Math.pow(i + 2, 2)} hojas</small></div><span>${i + 2} × ${i + 2}</span></div>`;
  const image = scene(i); article.querySelector('img').src = image; makeDemo(article.querySelector('.demo-grid'), i + 2, image); $('examples').append(article);
});
const questions = [
  ['¿Cómo convierto una imagen en un póster?', 'Sube una imagen, elige una cuadrícula, configura el papel y descarga el PDF. Cada hoja contiene un fragmento real, listo para imprimir y ensamblar.'],
  ['¿Qué tamaños de papel puedo utilizar?', 'A4 (210 × 297 mm), A3 (297 × 420 mm) y Carta (215,9 × 279,4 mm), en orientación vertical.'],
  ['¿Cuántas páginas puedo generar?', 'Puedes generar cuadrículas de 1×1 hasta 10×10: entre 1 y 100 páginas. La portada opcional añade una hoja aparte y no modifica la numeración del póster.'],
  ['¿Cómo consigo que la imagen encaje correctamente?', 'La imagen se escala sin deformación sobre el área ensamblada. «Imagen completa» conserva todos los bordes, pero puede dejar bandas blancas. «Llenar el póster» recorta los bordes sobrantes. La misma geometría se usa en la vista previa y el PDF.'],
  ['¿Puedo utilizar cualquier fotografía?', 'Puedes usar JPG, PNG o WebP de hasta 20 MB y 40 megapíxeles. Las imágenes grandes se optimizan hasta 20 megapíxeles o 6000 px de lado. La transparencia se imprime sobre blanco. Utiliza imágenes propias o con permiso, preferiblemente de alta resolución.'],
  ['¿Qué significa el solapamiento?', 'Es una franja de imagen repetida entre hojas vecinas. Superpón esos bordes al montar el póster. Por ejemplo, con A4, 3×3, margen de 10 mm y solapamiento de 5 mm, el área final es 560 × 821 mm. En 1×1 no hay solapamiento efectivo.'],
  ['¿Cómo evito los márgenes blancos?', 'Recorta los márgenes por las marcas exteriores. Usa «Llenar el póster» para evitar bandas dentro de la imagen. El margen de 0 mm requiere una impresora compatible con impresión sin borde y sin ampliación automática; la numeración queda entonces sobre una pequeña esquina de la imagen.'],
  ['¿La herramienta guarda mis imágenes?', 'No. La imagen y el PDF se procesan localmente en tu navegador, sin servidores, cuentas ni almacenamiento persistente. Los recursos de la imagen anterior se liberan al cambiarla o eliminarla.'],
  ['¿Cómo imprimo el PDF a tamaño real?', 'Selecciona el papel correcto, escala 100 % o «Tamaño real» y desactiva «Ajustar a página». No uses ampliación automática para impresión sin borde. Comprueba primero una hoja. El PDF se rasteriza a 120 ppp; una imagen pequeña no gana detalle al ampliarse.']
];
questions.forEach(([question, answer]) => {
  const details = document.createElement('details'); const summary = document.createElement('summary'); const paragraph = document.createElement('p');
  summary.textContent = question; paragraph.textContent = answer; details.append(summary, paragraph); $('faq').append(details);
});
$('upload-limit').textContent = `JPG, PNG o WebP · Máx. ${LIMITS.maxFileMB} MB / 40 MP`;
$('choose').addEventListener('click', () => $('file').click());
$('change').addEventListener('click', () => $('file').click());
$('hero-upload').addEventListener('click', () => { $('crear').scrollIntoView({ behavior: 'smooth' }); $('file').click(); });
$('file').addEventListener('change', event => loadFile(event.target.files[0]));
$('remove').addEventListener('click', removeImage);
for (const id of ['paper', 'margin', 'overlap', 'fit', 'cover']) $(id).addEventListener('change', update);
const dropzone = $('dropzone');
['dragenter', 'dragover'].forEach(type => dropzone.addEventListener(type, event => { event.preventDefault(); dropzone.classList.add('dragging'); }));
['dragleave', 'drop'].forEach(type => dropzone.addEventListener(type, event => { event.preventDefault(); dropzone.classList.remove('dragging'); }));
dropzone.addEventListener('drop', event => { if (event.dataTransfer.files.length > 1) notify('Selecciona una sola imagen cada vez.', true); else loadFile(event.dataTransfer.files[0]); });
window.addEventListener('dragover', event => event.preventDefault());
window.addEventListener('drop', event => event.preventDefault());
$('poster-preview').addEventListener('click', event => {
  if (!state.image) return;
  const rect = event.currentTarget.getBoundingClientRect(), g = geometry();
  const col = Math.min(g.n - 1, Math.floor((event.clientX - rect.left) / rect.width * g.width / g.stepX));
  const row = Math.min(g.n - 1, Math.floor((event.clientY - rect.top) / rect.height * g.height / g.stepY)); selectPage(row * g.n + col);
});
$('download').addEventListener('click', generatePDF);
$('zoom').addEventListener('click', () => { if (state.image) { drawPoster($('zoom-canvas'), geometry(), 2000); $('zoom-dialog').showModal(); } });
document.querySelectorAll('.close-dialog').forEach(button => button.addEventListener('click', () => button.closest('dialog').close()));
for (const id of ['privacy', 'contact']) $(id).addEventListener('click', () => {
  $('info-title').textContent = id === 'privacy' ? 'Privacidad · procesamiento local' : 'Contacto · información provisional';
  $('info-text').textContent = id === 'privacy' ? 'Tus archivos se procesan exclusivamente en este navegador. No se suben a servicios externos, no utilizamos *****ítica y no guardamos imágenes ni datos personales. Esta información técnica no sustituye una política legal de un futuro responsable del sitio.' : 'Aún no hay un canal de contacto publicado. Esta sección es provisional y deberá completarse con datos reales del responsable antes de publicar el servicio.';
  $('info-dialog').showModal();
});
// Actualiza el texto de la hora mostrado en la página.
function showTime() { $('currentTime').textContent = new Date().toUTCString(); }
showTime(); setInterval(showTime, 1000); $('year').textContent = new Date().getFullYear();
window.addEventListener('pagehide', () => { ++state.loadVersion; releaseImage(); });
update();
