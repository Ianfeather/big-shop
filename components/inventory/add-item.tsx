import { useRef, useState, type FormEvent } from 'react';
import Button from '@components/button';
import Message from '@components/message';
import Spinner from '@components/recipe-form/spinner';
import useInventory from '@hooks/use-inventory';
import type { InventoryItem } from '../../types/models';
import Fields from './fields';
import styles from './index.module.css';

const NOTHING: InventoryItem = { name: '', quantity: '', unit: '', location: 'cupboard' };

const AddItem = () => {
  const { add } = useInventory();
  const [item, setItem] = useState(NOTHING);
  const name = useRef<HTMLInputElement>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (add.isPending || !item.name.trim()) return;
    try {
      await add.mutateAsync([item]);
      // The place stays, because people go through one shelf at a time.
      setItem({ ...NOTHING, location: item.location });
      name.current?.focus();
    } catch {
      // Shown below, with what was typed still there.
    }
  };

  return (
    <form className={styles.add} aria-label="Add an item" onSubmit={submit}>
      <Fields named item={item} onChange={setItem} nameRef={name} />
      <Button type="submit" style="primary" outline={false} disabled={add.isPending}>
        Add
        {add.isPending && <Spinner />}
      </Button>
      {add.isError && <Message status="error" message="That wasn’t added" details="Please try again." />}
    </form>
  );
};

export default AddItem;
