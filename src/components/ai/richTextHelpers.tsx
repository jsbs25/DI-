import React from 'react';

/* ── 1. Zero-Dependency LaTeX Math Formatter (XSS-safe React elements) ── */

const LATEX_SYMBOLS: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε',
  zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ',
  lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', varpi: 'ϖ',
  rho: 'ρ', varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ',
  phi: 'φ', varphi: 'ϕ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π',
  Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  infty: '∞', pm: '±', mp: '∓', times: '×', div: '÷', cdot: '·', ast: '∗', star: '⋆',
  circ: '∘', bullet: '•', oplus: '⊕', otimes: '⊗',
  leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠', approx: '≈',
  equiv: '≡', sim: '∼', simeq: '≃', cong: '≅', propto: '∝',
  ll: '≪', gg: '≫',
  to: '→', rightarrow: '→', leftarrow: '←', leftrightarrow: '↔', mapsto: '↦',
  Rightarrow: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔', iff: '⇔', implies: '⇒',
  sum: '∑', prod: '∏', int: '∫', iint: '∬', iiint: '∭', oint: '∮',
  partial: '∂', nabla: '∇', forall: '∀', exists: '∃', nexists: '∄', empty: '∅', varnothing: '∅',
  in: '∈', notin: '∉', ni: '∋', subset: '⊂', supset: '⊃', subseteq: '⊆', supseteq: '⊇',
  cup: '∪', cap: '∩', bigcup: '⋃', bigcap: '⋂', setminus: '∖',
  land: '∧', lor: '∨', lnot: '¬', neg: '¬', top: '⊤', bot: '⊥',
  deg: '°', angle: '∠', perp: '⊥', parallel: '∥', therefore: '∴', because: '∵',
  prime: '′', hbar: 'ℏ', ell: 'ℓ', Re: 'ℜ', Im: 'ℑ', aleph: 'ℵ',
  langle: '⟨', rangle: '⟩', lceil: '⌈', rceil: '⌉', lfloor: '⌊', rfloor: '⌋',
  ldots: '…', cdots: '⋯', vdots: '⋮', ddots: '⋱', dots: '…',
  quad: ' ', qquad: '  ',
};

const BLACKBOARD_MAP: Record<string, string> = {
  R: 'ℝ', N: 'ℕ', Z: 'ℤ', Q: 'ℚ', C: 'ℂ', E: '𝔼', P: 'ℙ', F: '𝔽', H: 'ℍ',
};

export function renderLatexInlineNodes(expr: string, keyPrefix: string): React.ReactNode[] {
  const s = expr
    .replace(/\\left\s*([([{|.])/g, (_, ch) => (ch === '.' ? '' : ch))
    .replace(/\\right\s*([)\]}|.])/g, (_, ch) => (ch === '.' ? '' : ch))
    .replace(/\\(?:text|mathrm|operatorname|mbox)\{([^}]*)\}/g, '$1')
    .replace(/\\(?:mathbf|boldsymbol|bm)\{([^}]*)\}/g, '$1')
    .replace(/\\mathbb\{([A-Za-z])\}/g, (_, ch) => BLACKBOARD_MAP[ch] || ch)
    .replace(/\\(?:displaystyle|textstyle|scriptstyle)\b/g, '')
    .trim();

  const out: React.ReactNode[] = [];
  let i = 0;
  let k = 0;

  const readGroup = (startIdx: number): { content: string; nextIdx: number } => {
    if (s[startIdx] !== '{') {
      if (s[startIdx] === '\\') {
        const m = s.slice(startIdx + 1).match(/^([A-Za-z]+)/);
        if (m) {
          return { content: `\\${m[1]}`, nextIdx: startIdx + 1 + m[1].length };
        }
      }
      return { content: s[startIdx] || '', nextIdx: startIdx + 1 };
    }
    let depth = 0;
    let j = startIdx;
    while (j < s.length) {
      if (s[j] === '{') depth += 1;
      else if (s[j] === '}') {
        depth -= 1;
        if (depth === 0) {
          return { content: s.slice(startIdx + 1, j), nextIdx: j + 1 };
        }
      }
      j += 1;
    }
    return { content: s.slice(startIdx + 1), nextIdx: s.length };
  };

  while (i < s.length) {
    // \frac{a}{b} or \dfrac{a}{b} or \tfrac{a}{b}
    if (s.startsWith('\\frac', i) || s.startsWith('\\dfrac', i) || s.startsWith('\\tfrac', i)) {
      let cur = i + (s.startsWith('\\frac', i) ? 5 : 6);
      while (cur < s.length && s[cur] === ' ') cur++;
      const num = readGroup(cur);
      cur = num.nextIdx;
      while (cur < s.length && s[cur] === ' ') cur++;
      const den = readGroup(cur);
      out.push(
        <span
          key={`${keyPrefix}-f-${k++}`}
          className="mx-0.5 inline-flex flex-col items-center align-middle leading-none text-[0.86em] not-italic"
        >
          <span className="border-b border-current px-1 pb-0.5">
            {renderLatexInlineNodes(num.content, `${keyPrefix}-fn-${k}`)}
          </span>
          <span className="px-1 pt-0.5">
            {renderLatexInlineNodes(den.content, `${keyPrefix}-fd-${k}`)}
          </span>
        </span>
      );
      i = den.nextIdx;
      continue;
    }

    // \sqrt[n]{x} or \sqrt{x}
    if (s.startsWith('\\sqrt', i)) {
      let cur = i + 5;
      while (cur < s.length && s[cur] === ' ') cur++;
      let rootDegree = '';
      if (s[cur] === '[') {
        const closeBracket = s.indexOf(']', cur + 1);
        if (closeBracket > cur) {
          rootDegree = s.slice(cur + 1, closeBracket);
          cur = closeBracket + 1;
        }
      }
      while (cur < s.length && s[cur] === ' ') cur++;
      const rad = readGroup(cur);
      out.push(
        <span key={`${keyPrefix}-sq-${k++}`} className="inline-flex items-baseline">
          {rootDegree && <sup className="mr-[-2px] text-[0.65em]">{rootDegree}</sup>}
          <span className="mr-0.5 not-italic">√</span>
          <span className="border-t border-current px-0.5 leading-tight">
            {renderLatexInlineNodes(rad.content, `${keyPrefix}-sqr-${k}`)}
          </span>
        </span>
      );
      i = rad.nextIdx;
      continue;
    }

    // \hat{x}, \bar{x}, \overline{x}, \vec{x}
    const accentMatch = s.slice(i).match(/^\\(hat|bar|overline|vec|tilde)\b/);
    if (accentMatch) {
      const accent = accentMatch[1];
      let cur = i + accentMatch[0].length;
      while (cur < s.length && s[cur] === ' ') cur++;
      const inner = readGroup(cur);
      const comb = accent === 'hat' ? '\u0302' : accent === 'vec' ? '\u20D7' : accent === 'tilde' ? '\u0303' : '';
      if (accent === 'bar' || accent === 'overline') {
        out.push(
          <span key={`${keyPrefix}-ov-${k++}`} className="border-t border-current leading-tight">
            {renderLatexInlineNodes(inner.content, `${keyPrefix}-ovc-${k}`)}
          </span>
        );
      } else {
        out.push(
          <span key={`${keyPrefix}-ac-${k++}`}>
            {renderLatexInlineNodes(inner.content, `${keyPrefix}-acc-${k}`)}
            {comb}
          </span>
        );
      }
      i = inner.nextIdx;
      continue;
    }

    // \command
    if (s[i] === '\\') {
      const m = s.slice(i + 1).match(/^([A-Za-z]+|[,;:!%{}| ])/);
      if (m) {
        const cmd = m[1];
        if (LATEX_SYMBOLS[cmd]) {
          out.push(LATEX_SYMBOLS[cmd]);
        } else if (cmd === ',' || cmd === ';' || cmd === ':' || cmd === ' ') {
          out.push(' ');
        } else if (cmd === '!') {
          // thin negative space
        } else if (cmd === '%' || cmd === '{' || cmd === '}' || cmd === '|') {
          out.push(cmd);
        } else {
          out.push(
            <span key={`${keyPrefix}-op-${k++}`} className="not-italic">
              {cmd}
            </span>
          );
        }
        i += 1 + cmd.length;
        continue;
      }
    }

    // Superscript ^
    if (s[i] === '^' && i + 1 < s.length) {
      const g = readGroup(i + 1);
      out.push(
        <sup key={`${keyPrefix}-sup-${k++}`} className="text-[0.74em] leading-none">
          {renderLatexInlineNodes(g.content, `${keyPrefix}-sp-${k}`)}
        </sup>
      );
      i = g.nextIdx;
      continue;
    }

    // Subscript _
    if (s[i] === '_' && i + 1 < s.length) {
      const g = readGroup(i + 1);
      out.push(
        <sub key={`${keyPrefix}-sub-${k++}`} className="text-[0.74em] leading-none">
          {renderLatexInlineNodes(g.content, `${keyPrefix}-sb-${k}`)}
        </sub>
      );
      i = g.nextIdx;
      continue;
    }

    // Plain run
    const nextSpecial = s.slice(i + 1).search(/[\\^_]/);
    if (nextSpecial === -1) {
      out.push(s.slice(i));
      break;
    }
    out.push(s.slice(i, i + 1 + nextSpecial));
    i += 1 + nextSpecial;
  }

  return out;
}

/* ── 2. Multi-Language Lexical Code Syntax Highlighter (XSS-safe React spans) ── */

const CODE_KEYWORDS = new Set([
  // JS / TS
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do', 'switch',
  'case', 'break', 'continue', 'default', 'try', 'catch', 'finally', 'throw', 'new', 'class',
  'extends', 'implements', 'interface', 'type', 'enum', 'import', 'export', 'from', 'as',
  'async', 'await', 'yield', 'void', 'typeof', 'instanceof', 'in', 'of', 'true', 'false',
  'null', 'undefined', 'this', 'super', 'public', 'private', 'protected', 'readonly', 'static',
  'declare', 'namespace', 'keyof', 'infer', 'satisfies',
  // Python
  'def', 'elif', 'lambda', 'pass', 'with', 'None', 'True', 'False', 'and', 'or', 'not', 'is',
  'global', 'nonlocal', 'assert', 'del', 'raise', 'except',
  // Swift
  'func', 'struct', 'protocol', 'extension', 'guard', 'defer', 'actor', 'some', 'any',
  'nil', 'self', 'Self', 'init', 'deinit', 'mutating', 'override', 'fileprivate', 'internal', 'open', 'where',
  // SQL
  'SELECT', 'FROM', 'WHERE', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'FULL', 'ON',
  'GROUP', 'ORDER', 'BY', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE', 'CREATE',
  'TABLE', 'ALTER', 'DROP', 'INDEX', 'VIEW', 'LIMIT', 'OFFSET', 'AS', 'AND', 'OR', 'NOT',
  'NULL', 'DISTINCT', 'HAVING', 'UNION', 'ALL', 'CASE', 'WHEN', 'THEN', 'END', 'PRIMARY', 'KEY',
  // Rust / Go / Bash
  'fn', 'pub', 'mut', 'match', 'impl', 'trait', 'use', 'mod', 'package', 'go', 'chan',
  'echo', 'fi', 'then', 'done', 'esac', 'local', 'trap',
]);

const CODE_TYPES = new Set([
  'string', 'number', 'boolean', 'unknown', 'never', 'object', 'symbol', 'bigint',
  'Int', 'Double', 'Float', 'Bool', 'String', 'Array', 'Dictionary', 'Optional', 'Void',
  'Promise', 'Record', 'Partial', 'Required', 'Omit', 'Pick', 'Map', 'Set', 'Date', 'Error',
  'int', 'float', 'str', 'bool', 'list', 'dict', 'tuple', 'set', 'bytes',
  'VARCHAR', 'INTEGER', 'TEXT', 'BOOLEAN', 'TIMESTAMP', 'UUID', 'JSONB', 'NUMERIC',
]);

const CODE_TOKEN_RE =
  /(<!--[\s\S]*?-->|\/\/[^\n]*|#[^\n]*|--[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(@[A-Za-z_][A-Za-z0-9_]*)|(<\/?[A-Za-z][A-Za-z0-9-]*)|(\b\d+(?:\.\d+)?(?:px|rem|em|vh|vw|%|ms|s)?\b)|(\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

export function highlightCodeBody(code: string, lang: string): React.ReactNode[] {
  const lower = (lang || '').trim().toLowerCase();
  const supportsHashComment = ['py', 'python', 'bash', 'sh', 'zsh', 'shell', 'yaml', 'yml', 'toml', 'ruby', 'rb'].includes(lower);
  const supportsDashComment = ['sql', 'postgres', 'postgresql', 'sqlite', 'mysql'].includes(lower);
  const isHtmlLike = ['html', 'htm', 'xml', 'svg', 'jsx', 'tsx', 'vue', 'svelte'].includes(lower);
  const isJson = lower === 'json' || lower === 'jsonc';

  const nodes: React.ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let k = 0;
  CODE_TOKEN_RE.lastIndex = 0;

  while ((match = CODE_TOKEN_RE.exec(code)) !== null) {
    const [full, comment, str, decorator, tag, num, ident] = match;

    if (comment) {
      if (comment.startsWith('#') && !supportsHashComment) continue;
      if (comment.startsWith('--') && !supportsDashComment) continue;
      if (comment.startsWith('<!--') && !isHtmlLike) continue;
    }
    if (tag && !isHtmlLike) {
      // Backtrack to allow normal lexing after '<'
      CODE_TOKEN_RE.lastIndex = match.index + 1;
      continue;
    }

    if (match.index > lastIdx) {
      nodes.push(code.slice(lastIdx, match.index));
    }

    if (comment) {
      nodes.push(
        <span key={k++} className="italic text-[#7C7469]">
          {comment}
        </span>
      );
    } else if (str) {
      // In JSON, highlight keys differently from string values
      const rest = code.slice(CODE_TOKEN_RE.lastIndex);
      if (isJson && /^\s*:/.test(rest)) {
        nodes.push(
          <span key={k++} className="text-[#D8B67D]">
            {str}
          </span>
        );
      } else {
        nodes.push(
          <span key={k++} className="text-[#9BB08E]">
            {str}
          </span>
        );
      }
    } else if (decorator) {
      nodes.push(
        <span key={k++} className="text-[#D8B67D]">
          {decorator}
        </span>
      );
    } else if (tag) {
      nodes.push(
        <span key={k++} className="text-[#D88A6B]">
          {tag}
        </span>
      );
    } else if (num) {
      nodes.push(
        <span key={k++} className="text-[#D88A6B]">
          {num}
        </span>
      );
    } else if (ident) {
      if (CODE_KEYWORDS.has(ident) || (supportsDashComment && CODE_KEYWORDS.has(ident.toUpperCase()))) {
        nodes.push(
          <span key={k++} className="font-medium text-[#D8B67D]">
            {ident}
          </span>
        );
      } else if (CODE_TYPES.has(ident) || /^[A-Z][A-Za-z0-9_]*$/.test(ident)) {
        nodes.push(
          <span key={k++} className="text-[#D8B67D]/90">
            {ident}
          </span>
        );
      } else if (code[CODE_TOKEN_RE.lastIndex] === '(') {
        nodes.push(
          <span key={k++} className="text-[#EDE7DC]">
            {ident}
          </span>
        );
      } else {
        nodes.push(
          <span key={k++} className="text-[#EDE7DC]">
            {ident}
          </span>
        );
      }
    } else {
      nodes.push(full);
    }

    lastIdx = CODE_TOKEN_RE.lastIndex;
  }

  if (lastIdx < code.length) {
    nodes.push(code.slice(lastIdx));
  }
  return nodes;
}

/* ── 3. Code File Extension Mapper for 1-Click Download ── */

export function getCodeFileExtension(lang: string): string {
  const l = (lang || '').trim().toLowerCase();
  const map: Record<string, string> = {
    ts: 'ts',
    typescript: 'ts',
    tsx: 'tsx',
    js: 'js',
    javascript: 'js',
    jsx: 'jsx',
    react: 'tsx',
    py: 'py',
    python: 'py',
    swift: 'swift',
    sql: 'sql',
    postgres: 'sql',
    postgresql: 'sql',
    html: 'html',
    htm: 'html',
    css: 'css',
    scss: 'scss',
    json: 'json',
    yaml: 'yaml',
    yml: 'yml',
    sh: 'sh',
    bash: 'sh',
    zsh: 'sh',
    shell: 'sh',
    md: 'md',
    markdown: 'md',
    svg: 'svg',
    mermaid: 'mmd',
    rs: 'rs',
    rust: 'rs',
    go: 'go',
    java: 'java',
    cpp: 'cpp',
    c: 'c',
  };
  return map[l] || 'txt';
}
