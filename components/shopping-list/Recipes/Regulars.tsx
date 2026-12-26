import { useState } from 'react';
import styles from './index.module.css';
import SidebarHeading from '../../sidebar-heading';
import Button from '@components/button';
import type { RegularItem } from '../../../types/models';

interface RegularsProps {
  regulars: RegularItem[];
  isOnList: (name: string) => boolean;
  onToggle: (name: string) => void;
  onAddAll: () => void;
  onRemove: (id: number) => void;
  failed: boolean;
}

// Pills rather than rows like the Recipes below: these names are short, and a
// household can have twenty of them, which as rows would push the Recipes off
// the screen.
const Regulars = ({ regulars, isOnList, onToggle, onAddAll, onRemove, failed }: RegularsProps) => {
  const [editing, setEditing] = useState(false);
  const error = failed && <p role="alert" className={styles.regularsError}>Your regulars didn&rsquo;t save. Try again.</p>;

  // The tickbox under "Fancy something extra?" is where the first one comes from.
  if (!regulars.length) return error || null;

  return (
    <section aria-labelledby="regulars-heading" className={styles.regularsPanel}>
      <div className={styles.regularsHeader}>
        <SidebarHeading><span id="regulars-heading">Your regulars</span></SidebarHeading>
        <Button text type="button" aria-label={editing ? 'Done editing your regulars' : 'Edit your regulars'} onClick={() => setEditing(!editing)}>
          {editing ? 'Done' : 'Edit'}
        </Button>
      </div>
      {error}
      <ul className={styles.regulars}>
        {regulars.map(({ id, name }) => {
          const onList = isOnList(name);
          return (
            <li key={id}>
              {editing ? (
                <button type="button" className={styles.regular} aria-label={`Remove ${name} from your regulars`} onClick={() => onRemove(id)}>
                  <span className={styles.regularName}>{name}</span>
                  <span aria-hidden="true">&times;</span>
                </button>
              ) : (
                <button type="button" role="checkbox" aria-checked={onList} className={`${styles.regular} ${onList ? styles.regularOnList : ''}`} onClick={() => onToggle(name)}>
                  <span className={styles.regularName}>{name}</span>
                  <span aria-hidden="true">{onList ? '✓' : '+'}</span>
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {!editing && regulars.length > 1 && !regulars.every(({ name }) => isOnList(name)) && (
        <Button text type="button" onClick={onAddAll}>Put them all on the list</Button>
      )}
    </section>
  );
};

export default Regulars;
