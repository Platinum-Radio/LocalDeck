export type ConnectTemplate = 'php' | 'wordpress' | 'laravel' | 'symfony';

// Protocol launches can never change the user's Windows association.
export function connectPreference(args: readonly string[]): boolean | undefined {
  if (args.length !== 1) return undefined;
  if (args[0] === '--localdeck-connect=enable') return true;
  if (args[0] === '--localdeck-connect=disable') return false;
  return undefined;
}

// A browser may request a blank wizard, never a command, project name, file or URL.
export function connectRequest(args: readonly string[]): ConnectTemplate | null {
  const links = args.filter(arg => /^localdeck:/i.test(arg));
  if (links.length !== 1) return null;
  const match = /^localdeck:\/\/new\/(php|wordpress|laravel|symfony)$/.exec(links[0]);
  return match && match[0] === links[0] ? match[1] as ConnectTemplate : null;
}
