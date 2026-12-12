import React from 'react';
import type { StageState } from '../hooks/useOneSearch';

export interface ProgressStagesProps {
  stages: StageState[];
  lang: 'zh' | 'en' | 'ar';
  title: string;
  cancelLabel: string;
  onCancel: () => void;
  showCancel: boolean;
}

/** 只点亮后端真实事件到达的阶段；计数为事件 payload 的真实数字。 */
export function ProgressStages({ stages, lang, title, cancelLabel, onCancel, showCancel }: ProgressStagesProps) {
  return (
    <section className="os-progress" aria-live="polite">
      <div className="os-progress-head">
        <span className="os-progress-title">{title}</span>
        {showCancel && (
          <button type="button" className="os-action" onClick={onCancel}>
            {cancelLabel}
          </button>
        )}
      </div>
      <ol className="os-stages">
        {stages.map((stage, i) => (
          <li key={stage.key} className={`os-stage${stage.reached ? ' is-reached' : ''}`}>
            <span className="os-stage-num">{String(i + 1).padStart(2, '0')}</span>
            <span>{lang === 'zh' ? stage.labelZh : stage.labelEn}</span>
            {stage.reached && typeof stage.count === 'number' && (
              <span className="os-stage-count">· {stage.count}</span>
            )}
            {stage.reached && stage.detail && (
              <span className="os-stage-detail" title={stage.detail}>{stage.detail}</span>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
