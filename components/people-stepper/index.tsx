import { UserIcon } from '@components/svg';
import styles from './index.module.css';

// The same bounds the API enforces (common.Recipe.Serves, ListPeopleInput).
const MIN_PEOPLE = 1;
const MAX_PEOPLE = 99;

interface PeopleStepperProps {
  label: string;
  people: number;
  onChange: (people: number) => void;
  // Boxed, to stand in a form beside text boxes.
  field?: boolean;
}

const PeopleStepper = ({ label, people, onChange, field = false }: PeopleStepperProps) => (
  <div className={`${styles.stepper} ${field ? styles.field : ''}`} role="group" aria-label={label}>
    <button type="button" aria-label="One fewer person" disabled={people <= MIN_PEOPLE} onClick={() => onChange(people - 1)}>−</button>
    <span className={styles.count} aria-live="polite">
      <UserIcon className={styles.icon} aria-hidden="true" />
      {people}
      <span className={styles.srOnly}> {people === 1 ? 'person' : 'people'}</span>
    </span>
    <button type="button" aria-label="One more person" disabled={people >= MAX_PEOPLE} onClick={() => onChange(people + 1)}>+</button>
  </div>
);

export default PeopleStepper;
