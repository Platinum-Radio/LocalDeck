import type { UpdateState } from '../electron/types';
import { compareVersions } from '../electron/versions';

// "current" in the updater means "no upgrade", not necessarily "same version".
export function updateChannelNotice(
  { status, currentVersion, latestVersion }: Pick<UpdateState, 'status' | 'currentVersion' | 'latestVersion'>,
  english: boolean
) {
  if (status !== 'current' || !latestVersion) return;
  try {
    if (compareVersions(currentVersion, latestVersion) <= 0) return;
  } catch {
    // Older saved states can contain display strings rather than version numbers.
    return;
  }
  return english ? {
    label: 'Newer than channel',
    title: 'Your installation is newer.',
    message: `You have LocalDeck ${currentVersion}. This channel offers ${latestVersion}. LocalDeck will not downgrade your installation.`
  } : {
    label: 'Nieuwer dan kanaal',
    title: 'Je installatie is nieuwer.',
    message: `Je gebruikt LocalDeck ${currentVersion}. Dit kanaal biedt ${latestVersion} aan. LocalDeck installeert geen oudere versie.`
  };
}
