import { useState } from 'react';
import Button from '@components/button';
import styles from './clear.module.css';

interface ClearListProps {
  onClick: () => void;
}

// Text actions rather than outlined buttons: on the one-sheet layout a bordered
// button at the foot of the list was the last box left on the page, and it now
// sits on the masthead where a solid button would compete with the title. The
// two-step confirm (and both labels) is unchanged - clearing the list is
// destructive and there's no undo.
const ClearList = ({ onClick }: ClearListProps) => {
  const [isClicked, setClicked] = useState(false);

  const handleClear = () => setClicked(true);
  const handleCancel = () => setClicked(false);

  return (
    <div className={styles.container}>
      {
        isClicked ?
        (
          <>
            <Button text style="danger" type="button" onClick={() => onClick()}>
              You sure? Click to confirm
            </Button>
            <Button text type="button" onClick={() => handleCancel()}>Cancel</Button>
          </>
        ) :
        <Button text style="danger" icon="trash" type="button" onClick={() => handleClear()}>
          Clear list and start over
        </Button>
      }
    </div>
  );
}

export default ClearList;
