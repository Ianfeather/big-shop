import { useId, type Ref } from 'react';
import useIngredientNames from '@hooks/use-ingredient-names';
import useUnits from '@hooks/use-units';
import { PLACE_NAMES, PLACES, type Place } from '../../lib/inventory/items';
import type { InventoryItem } from '../../types/models';
import styles from './index.module.css';

interface FieldsProps<Item> {
  item: Item;
  onChange: (item: Item) => void;
  // Left out for an item already saved, whose name can't change.
  named?: boolean;
  nameRef?: Ref<HTMLInputElement>;
}

// The name, amount and place of one item: typed in, read from a photo or saved.
const Fields = <Item extends InventoryItem>({ item, onChange, named, nameRef }: FieldsProps<Item>) => {
  const id = useId();
  const names = useIngredientNames();
  const units = useUnits().map(({ name }) => name).filter(Boolean);
  // A photo can bring a Unit the catalog does not have yet.
  const options = !item.unit || units.includes(item.unit) ? units : [item.unit, ...units];

  return (
    <div className={styles.fields}>
      {named && (
        <div className={styles.nameField}>
          <label htmlFor={`${id}-name`}>Item</label>
          <input
            id={`${id}-name`}
            ref={nameRef}
            value={item.name}
            list={`${id}-names`}
            autoComplete="off"
            autoCapitalize="none"
            required
            onChange={(e) => onChange({ ...item, name: e.target.value })}
          />
          <datalist id={`${id}-names`}>
            {names.map(({ name }) => <option key={name} value={name} />)}
          </datalist>
        </div>
      )}
      <div>
        <label htmlFor={`${id}-quantity`}>Amount</label>
        <input
          id={`${id}-quantity`}
          value={item.quantity}
          autoComplete="off"
          inputMode="decimal"
          placeholder="Optional"
          // The number the API can read, as a decimal or a fraction.
          pattern="\s*(\d+(\.\d+)?|\.\d+|(\d+\s+)?\d+/0*[1-9]\d*)\s*"
          title="A number, such as 2, 1.5 or 1/2"
          onChange={(e) => onChange({ ...item, quantity: e.target.value })}
        />
      </div>
      <div>
        <label htmlFor={`${id}-unit`}>Unit</label>
        <select id={`${id}-unit`} value={item.unit} onChange={(e) => onChange({ ...item, unit: e.target.value })}>
          <option value="">None</option>
          {options.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor={`${id}-place`}>Kept in</label>
        <select id={`${id}-place`} value={item.location} onChange={(e) => onChange({ ...item, location: e.target.value as Place })}>
          {PLACES.map((place) => <option key={place} value={place}>{PLACE_NAMES[place]}</option>)}
        </select>
      </div>
    </div>
  );
};

export default Fields;
