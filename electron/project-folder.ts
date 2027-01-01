// Shared by the Windows wizard and the main process. Never send the displayed
// child path as ParentDir: scaffold-project.ps1 adds the folder exactly once.
export function projectSlug(name: string) {
  return name.trim().toLowerCase().replace(/\.(?:local|localhost|test)$/, '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

const windowsPath = (value: string) => value.trim().replace(/\//g, '\\').replace(/\\+$/, '');

export function newProjectFolder(name: string, parent: string, projects: readonly {path: string}[]) {
  const slug = projectSlug(name);
  const base = windowsPath(parent);
  const valid = !!slug && slug.length <= 63 && !/^(?:con|prn|aux|nul|com\d|lpt\d)$/.test(slug);
  const destination = base && valid ? base + '\\' + slug : '';
  const taken = !!destination && projects.some(p => windowsPath(p.path).toLowerCase() === destination.toLowerCase());
  return {slug, destination, valid, taken};
}
