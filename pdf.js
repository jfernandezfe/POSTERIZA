/* Small local PDF writer: PDF 1.4, JPEG page images, physical MediaBox sizes.
   No remote scripts, fonts, uploads or package dependencies. */
(() => {
  const encode = text => new TextEncoder().encode(text);
  class PosterPDF {
    constructor() { this.pages = []; }
    addPage(jpeg, widthPixels, heightPixels, widthMm, heightMm) {
      this.pages.push({ jpeg, widthPixels, heightPixels, widthMm, heightMm });
    }
    toBlob() {
      const objects = [];
      const reserve = () => { objects.push(null); return objects.length; };
      const set = (id, chunks) => { objects[id - 1] = chunks; };
      const catalog = reserve(), pagesRoot = reserve();
      const kids = [];
      for (const page of this.pages) {
        const pageId = reserve(), imageId = reserve(), contentId = reserve();
        kids.push(`${pageId} 0 R`);
        const w = (page.widthMm * 72 / 25.4).toFixed(5);
        const h = (page.heightMm * 72 / 25.4).toFixed(5);
        set(imageId, [encode(`<< /Type /XObject /Subtype /Image /Width ${page.widthPixels} /Height ${page.heightPixels} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`), page.jpeg, encode('\nendstream')]);
        const content = encode(`q\n${w} 0 0 ${h} 0 0 cm\n/Im0 Do\nQ\n`);
        set(contentId, [encode(`<< /Length ${content.length} >>\nstream\n`), content, encode('endstream')]);
        set(pageId, [encode(`<< /Type /Page /Parent ${pagesRoot} 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`)]);
      }
      set(catalog, [encode(`<< /Type /Catalog /Pages ${pagesRoot} 0 R >>`)]);
      set(pagesRoot, [encode(`<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] >>`)]);
      const chunks = [encode('%PDF-1.4\n%Posteriza\n')];
      let position = chunks[0].length;
      const offsets = [0];
      objects.forEach((object, index) => {
        offsets.push(position);
        const body = [encode(`${index + 1} 0 obj\n`), ...object, encode('\nendobj\n')];
        body.forEach(chunk => { chunks.push(chunk); position += chunk.length; });
      });
      const xref = position;
      chunks.push(encode(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
      return new Blob(chunks, { type: 'application/pdf' });
    }
  }
  window.PosterPDF = PosterPDF;
})();
