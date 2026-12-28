import type {ComponentChildren} from 'preact';
import {Header} from './components/layout';
import styles from './Index.module.scss';

export interface ProjectData {
  name: string;
  fileName: string;
  url: string;
  filePath: string;
}

export interface ProjectSelectionProps {
  projects: ProjectData[];
  headerActions?: ComponentChildren;
}

export function ProjectSelection({
  projects,
  headerActions,
}: ProjectSelectionProps) {
  return (
    <div className={styles.root}>
      <Header className={styles.header}>
        Projects
        {headerActions}
      </Header>
      <div className={styles.list}>
        {projects.map(project => (
          <a className={styles.element} href={`./${project.url}`}>
            <div className={styles.title}>{project.name}</div>
            <div className={styles.subtitle}>{project.filePath}</div>
          </a>
        ))}
      </div>
    </div>
  );
}
