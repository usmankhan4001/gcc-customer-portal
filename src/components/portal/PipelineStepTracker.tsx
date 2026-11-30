import React from 'react';
import { Check } from '@phosphor-icons/react/dist/ssr';
import s from './dash.module.css';

interface PipelineStepTrackerProps {
  steps: string[];
  currentStep: number;
}

export default function PipelineStepTracker({ steps, currentStep }: PipelineStepTrackerProps) {
  return (
    <>
      <p className={s.stepCount}>
        Step {currentStep + 1} of {steps.length}: <strong>{steps[currentStep]}</strong>
      </p>
      <ol className={s.steps}>
        {steps.map((step, index) => {
          const now = index === currentStep;
          // Reaching the last step finishes the application, so it is shown as done.
          const done = index < currentStep || (now && index === steps.length - 1);
          return (
            <li
              key={step}
              className={`${s.step} ${done ? s.stepDone : ''} ${now ? s.stepNow : ''}`}
              aria-current={now ? 'step' : undefined}
            >
              <span className={s.node} aria-hidden="true">{done ? <Check size={16} weight="bold" /> : index + 1}</span>
              <span className={s.label}>
                {step}
                <span className="sr-only">{done ? ' (done)' : now ? ' (current)' : ' (not started)'}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </>
  );
}
