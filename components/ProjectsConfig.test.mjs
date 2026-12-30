import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, tsconfigPaths: true });
const React = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const { I18nProvider } = await jiti.import("@/hooks/useI18n");
const { ProjectsConfig } = await jiti.import("./ProjectsConfig.tsx");

const h = React.createElement;
const visibility = {
  entries: [
    { key: "/home/me/work/app", root: "/home/me/work/app", activeFamilies: 4, archivedFamilies: 1, lastModified: "2026-12-30T06:00:00.000Z", current: true },
    { key: "/home/me/old", root: "/home/me/old", activeFamilies: 0, archivedFamilies: 3, lastModified: "2026-12-01T06:00:00.000Z", current: false },
    { key: "/home/me/hidden", root: "/home/me/hidden", activeFamilies: 2, archivedFamilies: 0, lastModified: null, current: false },
    { key: "/home/me/old-hidden", root: "/home/me/old-hidden", activeFamilies: 0, archivedFamilies: 1, lastModified: null, current: false },
  ],
  hidden: ["/home/me/hidden", "/home/me/old-hidden"],
};
const render = (props = {}) => renderToStaticMarkup(h(I18nProvider, null, h(ProjectsConfig, {
  visibility,
  onSetHidden: async () => true,
  ...props,
})));

test("lists every project with its path, counts, current tag and visibility switch", () => {
  const html = render();
  assert.match(html, /Only the project pickers change; sessions and history stay as they are\./);
  assert.equal((html.match(/class="projects-config-row/g) ?? []).length, 4);
  assert.match(html, /<span class="projects-config-name" title="\/home\/me\/work\/app">app<\/span><span class="projects-config-current">Current<\/span>/);
  assert.match(html, /<code class="projects-config-path" title="\/home\/me\/work\/app">~\/work\/app<\/code>/);
  assert.match(html, /4 active · 1 archived · Last used 2026-12-30/);
  // Hidden rows carry the class and an off switch; visible ones an on switch.
  assert.match(html, /class="projects-config-row is-hidden"[\s\S]*?aria-checked="false" aria-label="Show hidden in project lists"/);
  assert.equal((html.match(/aria-checked="true"/g) ?? []).length, 2);
  assert.match(html, /aria-label="Show old-hidden in project lists"/);
  // The bulk actions: hide only archived-only projects still shown (old), restore all hidden keys.
  assert.match(html, /Hide archived projects · 1<\/button>/);
  assert.match(html, /Show all · 2<\/button>/);
});

test("shows a loading line before the sidebar's project list arrives", () => {
  const html = render({ visibility: null });
  assert.match(html, /Loading projects…/);
  assert.doesNotMatch(html, /projects-config-list/);
});

test("disables every control when no save handler is available", () => {
  const html = render({ onSetHidden: undefined });
  assert.equal((html.match(/role="switch" aria-checked="(?:true|false)"[^>]*disabled=""/g) ?? []).length, 4);
  assert.equal((html.match(/class="config-button config-button-small config-button-secondary" disabled=""/g) ?? []).length, 2);
});
