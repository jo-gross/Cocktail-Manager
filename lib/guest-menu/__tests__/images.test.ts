import { describe, expect, it } from 'vitest';
import postcss from 'postcss';
import { renderMenuSlots } from '../render';
import { BUILT_IN_TEMPLATES, resolveTemplate } from '../templates';
import { buildPublicMenuDto } from '../resolveCore';
import type { GuestMenuLayout, GuestMenuOutput } from '../schema';
import { buildInput, cocktail, manualDocument, resolverData } from './fixtures';

const data = resolverData([cocktail({ id: 'c1', name: 'Mojito', hasImage: true }), cocktail({ id: 'c2', name: 'Negroni', hasImage: true })]);

function render(templateId: string, output: GuestMenuOutput = 'web', layout?: GuestMenuLayout) {
  const doc = manualDocument(['c1', 'c2'], (document) => {
    for (const key of ['web', 'monitor', 'print'] as const) {
      document.outputs[key].fields = { ...document.outputs[key].fields, image: 'list' };
      if (layout) document.outputs[key].layout = layout;
    }
  });
  const { dto } = buildPublicMenuDto(buildInput(doc, { output }), data);
  const rendered = renderMenuSlots(dto, resolveTemplate({ templateId }), output);
  expect(rendered.errors).toEqual([]);
  expect(rendered.cssErrors).toEqual([]);
  return rendered;
}

/**
 * Declarations that apply to an element matched by the selectors `matches` accepts, in source order (later rules win
 * for these selectors, which all have the same shape). Rules in `@media print` are skipped unless `print` is set.
 */
function declarations(css: string, matches: (selector: string) => boolean, options: { print?: boolean } = {}): Record<string, string> {
  const result: Record<string, string> = {};
  postcss.parse(css).walkRules((rule) => {
    const media = rule.parent?.type === 'atrule' && (rule.parent as postcss.AtRule).name === 'media' ? (rule.parent as postcss.AtRule).params : '';
    if (media.includes('print') && !options.print) return;
    if (!rule.selectors.some(matches)) return;
    rule.walkDecls((decl) => {
      result[decl.prop] = decl.value;
    });
  });
  return result;
}

const endsWith = (suffix: string) => (selector: string) => selector.trim().endsWith(suffix) && !selector.includes('data-layout');

describe('guest menu images: list previews', () => {
  it('defines a portrait preview box for web and square boxes for monitor and print, focused on the lower middle', () => {
    const web = render('classic');
    const root = declarations(web.css, (selector) => selector.trim() === web.scope);
    expect(root['--gm-image-ratio']).toBe('3 / 4');
    expect(root['--gm-image-focus']).toBe('50% 60%');

    for (const output of ['monitor', 'print'] as const) {
      const rendered = render('classic', output);
      expect(rendered.rootAttributes['data-output']).toBe(output);
      const override = declarations(rendered.css, (selector) => selector.trim() === `${rendered.scope}[data-output="${output}"]`);
      expect(override['--gm-image-ratio']).toBe('1 / 1');
    }
  });

  it.each(BUILT_IN_TEMPLATES.map((template) => template.id))('crops the list preview of %s without distortion', (templateId) => {
    const rendered = render(templateId);
    const html = rendered.sections[0].items[0].html;
    if (!html.includes('<img')) {
      // Text-only templates (monitor-compact, print-elegant) show no list image.
      expect(['monitor-compact', 'print-elegant']).toContain(templateId);
      return;
    }
    if (html.includes('gm-card-media')) {
      const box = declarations(rendered.css, endsWith('.gm-card-media'));
      expect(box['aspect-ratio']).toBe('var(--gm-image-ratio)');
      expect(box.overflow).toBe('hidden');
      // Out of flow: the image cannot stretch the box (each card gets the same height, whatever the image format).
      const image = declarations(rendered.css, endsWith('.gm-card-media img'));
      expect(image).toMatchObject({ position: 'absolute', 'object-fit': 'cover', 'object-position': 'var(--gm-image-focus)' });
      return;
    }
    expect(html).toContain('gm-thumb');
    const thumb = declarations(rendered.css, endsWith('.gm-thumb'));
    expect(thumb['object-fit']).toBe('cover');
    expect(thumb['object-position']).toBe('var(--gm-image-focus)');
    expect(thumb.width).toBe(thumb.height);
  });

  it.each(['classic', 'minimal', 'speakeasy'])('gives tiles and gallery items of %s the preview box', (templateId) => {
    for (const layout of ['tiles', 'gallery'] as const) {
      const rendered = render(templateId, 'web', layout);
      expect(rendered.sections[0].items[0].html).toContain('gm-thumb');
      const tile = declarations(rendered.css, (selector) => selector.includes(`data-layout="${layout}"`) && selector.trim().endsWith('.gm-thumb'));
      expect(tile).toMatchObject({ 'aspect-ratio': 'var(--gm-image-ratio)', 'object-fit': 'cover', 'object-position': 'var(--gm-image-focus)' });
    }
  });

  it('never stretches an image', () => {
    for (const template of BUILT_IN_TEMPLATES) {
      postcss.parse(render(template.id).css).walkDecls('object-fit', (decl) => {
        expect(['cover', 'contain']).toContain(decl.value);
      });
    }
  });
});

describe('guest menu images: detail sheet', () => {
  it.each(BUILT_IN_TEMPLATES.map((template) => template.id))('shows the whole image in the detail of %s', (templateId) => {
    const rendered = render(templateId);
    expect(rendered.sections[0].items[0].detailHtml).toContain('class="gm-detail-image"');
    const detail = declarations(rendered.css, endsWith('.gm-detail-image'));
    expect(detail['object-fit']).toBe('contain');
    expect(detail.width).toBe('100%');
    expect(detail.height).toBe('auto');
    // The image's own ratio once loaded, the stored 9:16 before: no jump for standard images.
    expect(detail['aspect-ratio']).toBe('auto 9 / 16');
    expect(detail['max-height']).toBe('min(60dvh, 36rem)');
    // Letterboxing shows a calm surface from the theme, not the page behind it.
    expect(detail.background).toContain('var(--gm-text)');
    expect(detail.background).toContain('var(--gm-bg)');
  });
});
