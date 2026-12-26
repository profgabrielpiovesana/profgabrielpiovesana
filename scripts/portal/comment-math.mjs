const symbols = {
  'Operações': ['±|\\pm ', '×|\\times ', '÷|\\div ', '·|\\cdot ', '≈|\\approx ', '∞|\\infty '],
  'Frações e raízes': ['a/b|\\frac{#}{}','√|\\sqrt{#}','ⁿ√|\\sqrt[#]{}'],
  'Potências e índices': ['x²|{#}^2','xⁿ|{#}^{}','x₀|{#}_0','xᵢ|{#}_{}'],
  'Letras gregas': ['α|\\alpha ','β|\\beta ','γ|\\gamma ','Δ|\\Delta ','θ|\\theta ','λ|\\lambda ','μ|\\mu ','π|\\pi ','ρ|\\rho ','σ|\\sigma ','φ|\\phi ','ω|\\omega ','Ω|\\Omega '],
  'Vetores': ['v⃗|\\vec{#}','î|\\hat{#}','‖v‖|\\lVert #\\rVert'],
  'Relações': ['≤|\\le ','≥|\\ge ','≠|\\ne ','∝|\\propto ','→|\\to '],
  'Geometria': ['∠|\\angle ','⊥|\\perp ','∥|\\parallel ','°|^\\circ '],
  'Cálculo': ['∫|\\int_{#}^{} ','∑|\\sum_{#}^{} ','lim|\\lim_{#} ','dy/dx|\\frac{d#}{dx}'],
  'Conjuntos': ['ℝ|\\mathbb{R}','ℕ|\\mathbb{N}','ℤ|\\mathbb{Z}','∈|\\in ','∪|\\cup ','∩|\\cap ','⊂|\\subset '],
  'Matrizes': ['2×2|\\begin{pmatrix}# & b \\\\ c & d\\end{pmatrix}', '3×3|\\begin{bmatrix}# & b & c \\\\ d & e & f \\\\ g & h & i\\end{bmatrix}']
};

export function formulas(text) {
  const matches = [];
  const marks = /\\[\s\S]|\${1,2}/gu;
  let start;
  for (const token of text.matchAll(marks)) {
    const mark = token[0];
    if (!mark.startsWith('$')) continue;
    if (!start && mark==='$' && text[token.index-1]==='R' && !text.slice(0,token.index-1).match(/[a-zA-Z]$/)) continue;
    if (start && start.mark === mark) {
      const source = text.slice(start.index + mark.length, token.index);
      matches.push({...start, source, end:token.index+mark.length});
      start = null;
    } else if (!start) start = {index:token.index, mark};
  }
  return {matches, incomplete:Boolean(start)};
}

export async function typeset(node, formula) {
  const {source, mark} = formula;
  node.className = mark === '$$' ? 'gp-formula block-math' : 'gp-formula';
  const math = document.createElement('span');
  math.textContent = mark + source + mark;
  node.append(math);
  try {
    const {render} = await import('../katex/katex.mjs');
    if (!node.isConnected) return;
    render(source, math, {displayMode:mark==='$$', trust:false, strict:'error',
      maxExpand:250, maxSize:10, throwOnError:true});
  } catch (error) {
    math.textContent = mark + source + mark;
    const hint = document.createElement('small');
    hint.textContent = error.name === 'ParseError' ? ' Confira a fórmula LaTeX.' : ' Não foi possível exibir a fórmula.';
    node.append(hint);
  }
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.title = 'Copiar LaTeX';
  copy.setAttribute('aria-label', copy.title);
  copy.textContent = '⧉';
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(mark+source+mark);
      copy.textContent = '✓';
      setTimeout(()=>{copy.textContent='⧉'},1600);
    } catch { window.prompt('Copie a fórmula', mark+source+mark); }
  };
  node.append(copy);
}

export function mathTools(container, input, preview) {
  const pick = document.createElement('details');
  pick.className = 'gp-math-picker';
  pick.innerHTML = '<summary title="Inserir fórmula" aria-label="Inserir fórmula">ƒx</summary><div><p>Use $x$ na frase ou $$x$$ em destaque.</p><div class="math-mode"></div><select aria-label="Categoria de símbolos"></select><div class="math-symbols"></div></div>';
  container.append(pick);
  const select = pick.querySelector('select');
  function add(target,label,code,delimiter) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.title = code.replace('#','');
    button.onclick = () => {
      const {value, selectionStart:a, selectionEnd:b} = input;
      const inside = formulas(value).matches.some(f=>a>=f.index+f.mark.length && b<=f.end-f.mark.length);
      const mark = inside ? '' : delimiter || '$';
      const selection = value.slice(a,b);
      const content = code.replace('#',()=>selection);
      const replacement = mark+(content || ' ')+mark;
      if(value.length-b+a+replacement.length>input.maxLength) return window.alert('O comentário pode ter até 2.000 caracteres.');
      input.setRangeText(replacement,a,b,'end');
      const pos = a+mark.length+(code.includes('#') ? code.indexOf('#')+selection.length : content.length);
      input.setSelectionRange(pos,pos);
      preview.open = true;
      input.dispatchEvent(new Event('input',{bubbles:true}));
      input.focus();
    };
    target.append(button);
  }
  const modes = pick.querySelector('.math-mode');
  add(modes,'Na frase','#','$');
  add(modes,'Em destaque','#','$$');
  for (const name of Object.keys(symbols)) select.add(new Option(name,name));
  select.value='Frações e raízes';
  select.onchange=()=>{
    const row=pick.querySelector('.math-symbols');
    row.replaceChildren();
    for(const item of symbols[select.value]) add(row,...item.split('|'));
  };
  select.onchange();
}
