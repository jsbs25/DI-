import React from 'react';

/** 「正在干活」指示：三个点依次跳动（文字聊天、语音、小浏览器共用） */
export const WorkingDots: React.FC<{ className?: string }> = ({ className = '' }) => (
  <span className={`inline-flex items-end gap-[3px] ${className}`} aria-hidden="true">
    {[0, 1, 2].map((i) => (
      <span
        key={i}
        className="h-[5px] w-[5px] rounded-full bg-current animate-bounce"
        style={{ animationDelay: `${i * 160}ms`, animationDuration: '900ms' }}
      />
    ))}
  </span>
);

/**
 * 思考等待计时：自挂载起每秒更新「已等 X 秒」，让用户看得见还在处理、等了多久，
 * 不再是无声的「正在思考…」。独立组件自带状态，只重渲染这一小块文本。
 * 15 秒内不显示（正常快回复不打扰），超过才出现。
 */
export const ThinkingElapsed: React.FC<{ isZh?: boolean; className?: string }> = ({ isZh = true, className = '' }) => {
  const [sec, setSec] = React.useState(0);
  React.useEffect(() => {
    const t0 = Date.now();
    const timer = setInterval(() => setSec(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  if (sec < 15) return null;
  return (
    <span className={className}>
      {isZh ? `（已等 ${sec} 秒）` : ` (${sec}s)`}
    </span>
  );
};
