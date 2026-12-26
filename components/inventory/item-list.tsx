import { useState, type FormEvent } from 'react';
import Button from '@components/button';
import Message from '@components/message';
import useInventory from '@hooks/use-inventory';
import { ApiError } from '../../lib/api-client';
import { formatAmount, PLACE_NAMES, PLACES } from '../../lib/inventory/items';
import type { InventoryItem } from '../../types/models';
import Fields from './fields';
import styles from './index.module.css';

const Row = ({ item, update, onRemove }: { item: InventoryItem; update: ReturnType<typeof useInventory>['update']; onRemove: () => void }) => {
  const [edited, setEdited] = useState<InventoryItem>();
  const [error, setError] = useState<string>();

  if (!edited) {
    return (
      <li className={styles.item}>
        <span className={styles.itemName}>{item.name}</span>
        <span className={styles.amount}>{formatAmount(item)}</span>
        <Button type="button" iconOnly icon="pencil" aria-label={`Edit ${item.name}`} onClick={() => setEdited(item)} />
        <Button type="button" iconOnly icon="trash" aria-label={`Remove ${item.name}`} onClick={onRemove} />
      </li>
    );
  }

  const close = () => { setEdited(undefined); setError(undefined); };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await update.mutateAsync(edited);
      close();
    } catch (e) {
      setError(e instanceof ApiError && e.status === 409
        ? `You already have ${item.name} there. Remove one of them first.`
        : 'Please try again.');
    }
  };

  return (
    <li className={styles.editing}>
      <form aria-label={`Edit ${item.name}`} onSubmit={save}>
        <p className={styles.itemName}>{item.name}</p>
        <Fields item={edited} onChange={setEdited} />
        {error && <Message status="error" message="That didn’t save" details={error} />}
        <div className={styles.actions}>
          <Button type="submit" style="primary" outline={false} disabled={update.isPending}>Save</Button>
          <Button type="button" text onClick={close}>Cancel</Button>
        </div>
      </form>
    </li>
  );
};

// Everything the Account has, by where it is kept.
const ItemList = () => {
  const { items = [], add, update, remove } = useInventory();
  const [removed, setRemoved] = useState<InventoryItem>();

  return (
    <>
      <div role="status">
        {removed && !remove.isError && (
          <p className={styles.note}>
            Removed {removed.name}.{' '}
            <Button
              type="button"
              text
              onClick={() => {
                const { name, location, quantity, unit } = removed;
                add.mutate([{ name, location, quantity, unit }]);
                setRemoved(undefined);
              }}
            >
              Undo
            </Button>
          </p>
        )}
      </div>
      {add.isError && <Message status="error" message="That wasn’t put back" details="Add it again above." />}
      {remove.isError && <Message status="error" message="That wasn’t removed" details="Please try again." />}

      <div className={styles.places}>
        {PLACES.map((place) => {
          const here = items.filter(({ location }) => location === place);
          return here.length > 0 && (
            <section key={place} aria-label={PLACE_NAMES[place]}>
              <h2 className={styles.place}>{PLACE_NAMES[place]}</h2>
              <ul className={styles.items}>
                {here.map((item) => (
                  <Row
                    key={item.id}
                    item={item}
                    update={update}
                    onRemove={() => remove.mutate(item, { onSuccess: () => setRemoved(item) })}
                  />
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </>
  );
};

export default ItemList;
