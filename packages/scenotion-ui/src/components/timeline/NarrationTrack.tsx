import type {ComponentType} from 'preact';
import {useApplication} from '../../contexts';

export function NarrationTrack() {
  const {plugins} = useApplication();
  const extension = plugins.find(plugin => 'narrationTrack' in plugin) as
    | {narrationTrack: ComponentType}
    | undefined;
  const Track = extension?.narrationTrack;
  return Track ? <Track /> : null;
}
