import { KeyboardEvent, useState, useRef, useEffect } from 'react';
import Button from '@components/button';
import MealPlanCard from '@components/meal-plan';
import RecipeSuggestions from '@components/recipe-suggestions';
import type { ListStep, MealPlan, RecipeSuggestion } from '../../lib/dave/types';
import styles from './index.module.css';

export interface DaveMessage {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string | Date;
  plan?: MealPlan;
  suggestions?: RecipeSuggestion[];
  // The changes that would put the Shopping List back as it was before this.
  undo?: ListStep[];
  // The message whose plan this one put on the Shopping List.
  addedPlan?: number;
}

interface DaveChatProps {
  messages: DaveMessage[];
  onSendMessage: (message: string) => void;
  onSwapMeal: (message: DaveMessage, meal: number) => void;
  onAddPlan: (message: DaveMessage) => void;
  onUndo: (message: DaveMessage) => void;
  // The user is on the way to another page.
  onLeave: () => void;
  isLoading: boolean;
  // What Dave is doing, when it takes longer than an answer usually does.
  progress?: string | null;
}

const DaveChat = ({ messages, onSendMessage, onSwapMeal, onAddPlan, onUndo, onLeave, isLoading, progress }: DaveChatProps) => {
  const [input, setInput] = useState('');
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  // On a new message, not on every change to one: swapping a meal in a plan
  // should not move the page from under the finger.
  useEffect(() => {
    scrollToBottom();
  }, [messages.length]);

  // Only the newest plan can still be changed, and only the newest change undone:
  // an older one may have been built on since.
  const latestPlan = messages.findLast(message => message.plan)?.id;
  const latestChange = messages.findLast(message => message.undo)?.id;

  const handleSubmit = (e: { preventDefault: () => void }) => {
    e.preventDefault();
    if (input.trim() && !isLoading) {
      onSendMessage(input.trim());
      setInput('');
    }
  };

  const handleKeyPress = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit(e);
    }
  };

  const formatTime = (timestamp: string | Date) => {
    return new Intl.DateTimeFormat('en-US', {
      hour: '2-digit',
      minute: '2-digit'
    }).format(new Date(timestamp));
  };

  return (
    <div className={styles.chatContainer}>
      <div className={styles.messagesContainer}>
        {messages.map((message) => (
          <div
            key={message.id}
            className={`${styles.message} ${
              message.role === 'user' ? styles.userMessage : styles.assistantMessage
            }`}
          >
            <div className={styles.messageHeader}>
              <span className={styles.messageRole}>
                {message.role === 'user' ? 'You' : 'Dave'}
              </span>
              {/* The greeting can be rendered at build time, and hydrated in a
                  later minute. */}
              <span className={styles.messageTime} suppressHydrationWarning>
                {formatTime(message.timestamp)}
              </span>
            </div>
            <div className={styles.messageContent}>
              {message.content}
            </div>
            {message.plan && (
              <MealPlanCard
                plan={message.plan}
                disabled={isLoading}
                {...(message.id === latestPlan && {
                  onSwap: (meal: number) => onSwapMeal(message, meal),
                  onAdd: () => onAddPlan(message)
                })}
              />
            )}
            {message.suggestions && <RecipeSuggestions suggestions={message.suggestions} onImport={onLeave} />}
            {message.id === latestChange && (
              <Button className={styles.undo} type="button" disabled={isLoading} onClick={() => onUndo(message)}>Undo</Button>
            )}
          </div>
        ))}
        {isLoading && (
          <div className={`${styles.message} ${styles.assistantMessage}`}>
            <div className={styles.messageHeader}>
              <span className={styles.messageRole}>Dave</span>
            </div>
            <div className={styles.messageContent} role="status">
              {progress}
              <div className={styles.typingIndicator}>
                <span></span>
                <span></span>
                <span></span>
              </div>
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>
      
      <form onSubmit={handleSubmit} className={styles.inputForm}>
        <div className={styles.inputContainer}>
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyPress={handleKeyPress}
            placeholder="Ask Dave about meal planning, recipes, or shopping lists..."
            aria-label="Message Dave"
            className={styles.messageInput}
            rows={2}
          />
          <Button
            type="submit"
            style="primary"
            outline={false}
            disabled={!input.trim() || isLoading}
          >
            Send
          </Button>
        </div>
      </form>
    </div>
  );
};

export default DaveChat;