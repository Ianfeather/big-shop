import styles from './index.module.css';
import { KeyboardEvent, MouseEvent, useState } from 'react';
import SidebarInput from '../../sidebar-input';
import SidebarHeading from '../../sidebar-heading';
import Button from '@components/button';

interface AddExtraProps {
  // `regular` also saves it as a Regular Item, to put on later lists in one tap.
  onAdd: (item: string, regular: boolean) => void;
}

const AddExtra = ({ onAdd }: AddExtraProps) => {
  let [extraItem, setExtraItem] = useState('');
  // Stays ticked between items, so that somebody can enter all their regulars.
  const [regular, setRegular] = useState(false);

  function addExtraItemOnEnter(e: KeyboardEvent<HTMLInputElement>) {
    if (e.which !== 13) { return }
    onAdd(extraItem, regular);
    setExtraItem('');
  }

  function addExtra(e: MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    onAdd(extraItem, regular);
    setExtraItem('');
  }

  return  (
    <div className={styles.panel}>
      <SidebarHeading>Fancy something extra?</SidebarHeading>
      <div className={styles.extraListContainer}>
        <SidebarInput placeholder="beer, snacks..." id="extra-list-item" value={extraItem} onKeyPress={addExtraItemOnEnter} onChange={(e) => setExtraItem(e.target.value)} />
        {/* The one solid button on the page. Everything else here is a text
            action, which left the rail with no focal point at all. */}
        <Button style="primary" onClick={addExtra} className={styles.addButton}>Add</Button>
      </div>
      <label className={styles.saveRegular}>
        <input type="checkbox" checked={regular} onChange={(e) => setRegular(e.target.checked)} />
        I buy this regularly
      </label>
    </div>
  );
};

export default AddExtra;
