import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const pilotCardUrl = 'https://elife.myjobview.com/josh';
const pilotPreviewImage = 'https://mjv-el-card-pilot.josh463206.chatgpt.site/preview-be5a03affac25bfd.jpg';

function electronicLifeCardPreview(): Plugin {
  return {
    name: 'electronic-life-card-preview',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const index = bundle['index.html'];
        if (index?.type !== 'asset' || typeof index.source !== 'string') {
          this.error('The business-card preview needs the built MyJobView HTML.');
        }
        const title = 'Electronic Life Business Card';
        const html = index.source
          .replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`)
          .replace(/<meta property="og:image"[^>]*>/, [
            `<meta property="og:title" content="${title}">`,
            `<meta property="og:description" content="View and save my Electronic Life contact information.">`,
            `<meta property="og:url" content="${pilotCardUrl}">`,
            `<meta property="og:image" content="${pilotPreviewImage}">`,
            '<meta property="og:image:width" content="1200">',
            '<meta property="og:image:height" content="630">',
          ].join('\n    '))
          .replace(/<meta name="twitter:image"[^>]*>/, `<meta name="twitter:image" content="${pilotPreviewImage}">`);

        this.emitFile({
          type: 'asset',
          fileName: 'electronic-life-card-preview.html',
          source: html,
        });

        // Messages already has the JPEG when we share this alternate card URL.
        const attachmentHtml = html
          .replace(/<meta (?:property="og:image[^"]*"|name="twitter:(?:image|card)")[^>]*>\s*/g, '')
          .replace(pilotCardUrl, 'https://elife.myjobview.com/card/josh');
        this.emitFile({
          type: 'asset',
          fileName: 'electronic-life-card-attachment.html',
          source: attachmentHtml,
        });
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), electronicLifeCardPreview()],
});
