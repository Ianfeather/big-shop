import { useState } from 'react';
import Button from '@components/button';
import Message from '@components/message';
import PhotoButton from '@components/photo-button';
import Photo from '@components/photo-drafts/photo';
import Spinner from '@components/recipe-form/spinner';
import useInventory from '@hooks/use-inventory';
import usePhotoImport from '@hooks/use-photo-import';
import {
  addFound, formatAmount, PLACE_NAMES, PLACES, recorded, toSave, type FoundItem, type PhotographedItem,
} from '../../lib/inventory/items';
import type { InventoryItem } from '../../types/models';
import Fields from './fields';
import styles from './index.module.css';

interface KitchenPhoto {
  id: string;
  image: File;
  status: 'reading' | 'read' | 'empty' | 'failed';
  error?: string;
}

// How many photos are read at the same time.
const AT_ONCE = 3;

const Found = ({ item, existing, onChange }: {
  item: FoundItem;
  existing?: InventoryItem;
  onChange: (item: FoundItem) => void;
}) => {
  const [editing, setEditing] = useState(false);
  const name = item.name.trim() || 'this item';

  return (
    <li>
      <div className={styles.item}>
        <label className={styles.choice}>
          <input type="checkbox" checked={item.chosen} onChange={(e) => onChange({ ...item, chosen: e.target.checked })} />
          <span className={styles.itemName}>{item.name}</span>
        </label>
        <span className={styles.amount}>{formatAmount(item)}</span>
        <Button
          type="button"
          iconOnly
          icon={editing ? 'tick' : 'pencil'}
          aria-label={editing ? `Done with ${name}` : `Edit ${name}`}
          aria-expanded={editing}
          onClick={() => setEditing(!editing)}
        />
      </div>
      {item.unsure && <p className={styles.unsure}>Not sure about this one. Tick it if it’s right, or edit it.</p>}
      {existing && (
        <p className={styles.note}>
          {existing.quantity && item.quantity
            ? `Already in your kitchen as ${formatAmount(existing)}. This replaces it.`
            : 'Already in your kitchen.'}
        </p>
      )}
      {editing && (
        <div className={styles.editing}>
          {/* Correcting the name says what it is, so there is no longer a doubt. A
              new name also drops what was proposed for the old one. */}
          <Fields
            named
            item={item}
            onChange={({ key, name, quantity, unit, location }) => onChange(name === item.name
              ? { ...item, quantity, unit, location }
              : { key, name, quantity, unit, location, chosen: true, unsure: false })}
          />
        </div>
      )}
    </li>
  );
};

// Photo Import for the Inventory: everything found in the chosen photos, to be
// checked before any of it is saved.
const InventoryPhotos = () => {
  const { items = [], add } = useInventory();
  const [photos, setPhotos] = useState<KitchenPhoto[]>([]);
  const [found, setFound] = useState<FoundItem[]>([]);
  const [saved, setSaved] = useState(0);
  const { readPhoto } = usePhotoImport<{ items: PhotographedItem[] }>('inventory');

  const change = (id: string, changes: Partial<KitchenPhoto>) =>
    setPhotos((all) => all.map((photo) => (photo.id === id ? { ...photo, ...changes } : photo)));

  const read = async ({ id, image }: KitchenPhoto) => {
    change(id, { status: 'reading' });
    try {
      const { items: seen } = await readPhoto(image);
      setFound((all) => addFound(all, seen));
      change(id, { status: seen.length ? 'read' : 'empty' });
    } catch (error) {
      change(id, { status: 'failed', error: error instanceof Error ? error.message : 'This photo could not be read.' });
    }
  };

  const addPhotos = (files: File[]) => {
    const added = files.map((image): KitchenPhoto => ({ id: crypto.randomUUID(), image, status: 'reading' }));
    setPhotos((all) => [...all, ...added]);
    setSaved(0);
    const queue = [...added];
    const readNext = async (): Promise<void> => {
      const photo = queue.shift();
      if (!photo) return;
      await read(photo);
      return readNext();
    };
    for (let i = 0; i < AT_ONCE; i += 1) readNext();
  };

  const discard = () => { setPhotos([]); setFound([]); };

  const save = async () => {
    const batch = chosen.map(toSave);
    try {
      await add.mutateAsync(batch);
      setSaved(batch.length);
      discard();
    } catch {
      // Shown below, with everything still there.
    }
  };

  const reading = photos.filter(({ status }) => status === 'reading').length;
  const chosen = found.filter(({ chosen }) => chosen);
  const things = (count: number) => `${count} ${count === 1 ? 'item' : 'items'}`;

  return (
    <div className={styles.photoImport}>
      <PhotoButton label="Take or choose photos" onPhotos={addPhotos} multiple importing={reading > 0} disabled={add.isPending} />
      <p className={styles.note}>Photograph a shelf at a time, with labels facing you. You check everything before it’s saved.</p>
      <div role="status">
        {reading > 0 && <p className={styles.note}>Reading {reading} {reading === 1 ? 'photo' : 'photos'}…</p>}
        {saved > 0 && <p className={styles.note}>Added {things(saved)}.</p>}
      </div>

      {photos.length > 0 && (
        <div className={styles.thumbnails}>
          {photos.map((photo, index) => (
            <div key={photo.id} className={styles.thumbnail}>
              <Photo image={photo.image} alt={`photo ${index + 1}`} />
              {photo.status === 'empty' && <p className={styles.note}>No food found.</p>}
              {photo.status === 'failed' && (
                <>
                  <p role="alert" className={styles.note}>{photo.error}</p>
                  <Button type="button" text onClick={() => read(photo)}>Try again</Button>
                </>
              )}
            </div>
          ))}
        </div>
      )}

      {found.length > 0 && (
        <section aria-label="Found in your photos">
          <h2 className={styles.found}>Found in your photos</h2>
          <div className={styles.places}>
            {PLACES.map((place) => {
              const here = found.filter(({ location }) => location === place);
              return here.length > 0 && (
                <div key={place}>
                  <h3 className={styles.place}>{PLACE_NAMES[place]}</h3>
                  <ul className={styles.items}>
                    {here.map((item) => (
                      <Found
                        key={item.key}
                        item={item}
                        existing={recorded(items, item)}
                        onChange={(changed) => setFound((all) => all.map((other) => (other.key === item.key ? changed : other)))}
                      />
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {add.isError && found.length > 0 && (
        <Message status="error" message="That didn’t save" details="Check each amount is a number, then try again." />
      )}
      {photos.length > 0 && reading === 0 && (
        <div className={styles.actions}>
          {found.length > 0 && (
            <Button type="button" style="primary" outline={false} disabled={add.isPending || !chosen.length || chosen.some(({ name }) => !name.trim())} onClick={save}>
              Add {things(chosen.length)}
              {add.isPending && <Spinner />}
            </Button>
          )}
          <Button type="button" text disabled={add.isPending} onClick={discard}>Discard</Button>
        </div>
      )}
    </div>
  );
};

export default InventoryPhotos;
