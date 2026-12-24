import UserIcon from '@components/svg/user';
import styles from './index.module.css';

// The same bounds the API enforces (common.Recipe.Serves, ListPeopleInput).
export const MIN_PEOPLE = 1;
export const MAX_PEOPLE = 99;

interface PeopleStepperProps {
  recipeName: string;
  people: number;
  onChange: (people: number) => void;
}

const PeopleStepper = ({ recipeName, people, onChange }: PeopleStepperProps) => (
  <div className={styles.stepper} role="group" aria-label={`People for ${recipeName}`}>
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
