import {PresenterState} from '@motion-canvas/core';
import type {ComponentChildren, ComponentType} from 'preact';
import styles from './Editor.module.scss';
import {Console} from './components/console';
import {Footer} from './components/footer';
import {ElementSwitch, Navigation, ResizeableLayout} from './components/layout';
import {PresentationMode} from './components/presentation';
import {Settings, Threads, VideoSettings} from './components/sidebar';
import {Timeline} from './components/timeline';
import {Viewport} from './components/viewport';
import {usePanels} from './contexts';
import {usePresenterState} from './hooks';
import {EditorPanel} from './signals';

interface EditorProps {
  workspace?: ComponentType;
  navigationActions?: ComponentChildren;
}

export function Editor({workspace: Workspace, navigationActions}: EditorProps) {
  const state = usePresenterState();
  const {sidebar, bottom} = usePanels();

  if (state !== PresenterState.Initial) return <PresentationMode />;
  if (Workspace) return <Workspace />;

  return (
    <div className={styles.root}>
      <Navigation>{navigationActions}</Navigation>
      <ResizeableLayout
        id={`main-timeline`}
        hidden={bottom.isHidden}
        offset={-320}
        vertical
      >
        <ResizeableLayout
          id={`sidebar-viewport`}
          hidden={sidebar.isHidden}
          offset={400}
        >
          <ElementSwitch
            value={sidebar.current.value}
            cases={{
              [EditorPanel.VideoSettings]: VideoSettings,
              [EditorPanel.Threads]: Threads,
              [EditorPanel.Console]: Console,
              [EditorPanel.Settings]: Settings,
            }}
          />
          <Viewport />
        </ResizeableLayout>
        <ElementSwitch
          value={bottom.current.value}
          cases={{
            [EditorPanel.Timeline]: Timeline,
          }}
        />
      </ResizeableLayout>
      <Footer />
    </div>
  );
}
