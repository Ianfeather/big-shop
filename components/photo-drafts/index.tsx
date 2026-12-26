import { useState } from 'react';
import Link from 'next/link';
import Button from '@components/button';
import PhotoButton from '@components/photo-button';
import Form from '@components/recipe-form/Form';
import type usePhotoDrafts from '@hooks/use-photo-drafts';
import { mayContinue, type RecipeDraft } from '../../lib/recipe-import/drafts';
import type { Recipe } from '../../types/models';
import DraftCard from './draft-card';
import Photo from './photo';
import styles from './index.module.css';

interface SavedRecipe {
  id: number;
  name: string;
  message: string;
}

// Photo Import: each Recipe found in the chosen photos, beside the photo it came
// from, for the cook to check before it is saved.
const PhotoDrafts = ({ photos, drafts, dispatch, addPhotos, retryPhoto }: ReturnType<typeof usePhotoDrafts>) => {
  // `recipe` is built once, when Edit is pressed, because the form starts again
  // whenever it is given a different object.
  const [editing, setEditing] = useState<{ draft: RecipeDraft; recipe: Partial<Recipe> }>();
  const [saved, setSaved] = useState<SavedRecipe[]>([]);

  const reading = photos.filter(({ status }) => status === 'reading').length;
  const failed = photos.filter(({ status }) => status === 'failed');
  const photoNumber = (id: string) => photos.findIndex((photo) => photo.id === id) + 1;

  const photosOf = (draft: RecipeDraft) => (
    <div className={styles.photos}>
      {photos.filter(({ id }) => draft.photoIds.includes(id)).map(({ id, image }) => (
        <Photo key={id} image={image} alt={`photo ${photoNumber(id)}`} />
      ))}
    </div>
  );

  const edit = (draft: RecipeDraft) => {
    const { name, serves, ingredients, method, tags } = draft;
    setEditing({ draft, recipe: { name, serves, ingredients, method, tags } });
    // The form replaces the whole list, which may be scrolled a long way down.
    window.scrollTo(0, 0);
  };

  const finish = (draft: RecipeDraft, recipe: { id: number; name: string }, message: string) => {
    setSaved((done) => [...done, { ...recipe, message }]);
    dispatch({ type: 'removed', draftId: draft.id });
    setEditing(undefined);
  };

  if (editing) {
    return (
      <>
        <Button type="button" onClick={() => setEditing(undefined)}>Back without saving</Button>
        <div className={styles.editing}>{photosOf(editing.draft)}</div>
        <Form
          mode="new"
          initialRecipe={editing.recipe}
          importSource="photo"
          onCreated={(recipe) => finish(editing.draft, recipe, 'Saved')}
        />
      </>
    );
  }

  return (
    <>
      <PhotoButton label="Take or choose photos" onPhotos={addPhotos} multiple importing={reading > 0} disabled={false} />
      <p className={styles.note}>You can choose several at once, and check each recipe before it’s saved.</p>

      <div role="status">
        {reading > 0 && <p className={styles.note}>Reading {reading} {reading === 1 ? 'photo' : 'photos'}…</p>}
        {saved.map(({ id, name, message }, index) => (
          <p key={index} className={styles.saved}>{message} <Link href={`/recipes/${id}`}>{name}</Link></p>
        ))}
      </div>

      {failed.map(({ id, image, error }) => (
        <div key={id} className={styles.failed}>
          <Photo image={image} alt={`photo ${photoNumber(id)}`} />
          <div>
            <p role="alert">{error}</p>
            <div className={styles.actions}>
              <Button type="button" onClick={() => retryPhoto(id)}>Try again</Button>
              <Button type="button" text onClick={() => dispatch({ type: 'photoRemoved', photoId: id })}>Remove</Button>
            </div>
          </div>
        </div>
      ))}

      {drafts.map((draft, index) => (
        <div key={draft.id} className={styles.draft}>
          {photosOf(draft)}
          <DraftCard
            draft={draft}
            previous={drafts[index - 1]}
            asksToJoin={mayContinue({ photos, drafts }, drafts[index - 1], draft)}
            dispatch={dispatch}
            onEdit={() => edit(draft)}
            onSaved={(recipe, message) => finish(draft, recipe, message)}
          />
        </div>
      ))}
    </>
  );
};

export default PhotoDrafts;
