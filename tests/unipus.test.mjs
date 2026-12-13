import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

// U校园（ucontent.unipus.cn）填空/选择链路的回归测试。
// 覆盖 Issue #3 列出的缺陷：无 type 的 input 识别不到、隐藏 input 让答案错位、
// Directions 说明容器被当成题目、div.option 被点两次、多选只填第一个等。
const extension = new URL('../AutoUnipus/extension/', import.meta.url);
const source = (name) => readFileSync(new URL(name, extension), 'utf8');
const unipusTemplate = JSON.parse(source('templates/unipus.json'));

const VISIBLE_RECT = {
  width: 240,
  height: 28,
  top: 0,
  left: 0,
  right: 240,
  bottom: 28,
  x: 0,
  y: 0,
};

/**
 * 建一个带扩展运行环境的 jsdom 窗口。
 * jsdom 不做排版，getBoundingClientRect 恒为 0，而扩展用尺寸过滤隐藏空位，
 * 所以这里默认返回非零矩形；需要模拟"零尺寸"的元素加 data-zero-size="1"。
 */
function createWindow(html) {
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, {
    url: 'https://ucontent.unipus.cn/student/practice/1',
    runScripts: 'outside-only',
  });
  const { window } = dom;
  window.Element.prototype.getBoundingClientRect = function getBoundingClientRect() {
    if (this.dataset && this.dataset.zeroSize === '1') {
      return { ...VISIBLE_RECT, width: 0, height: 0, right: 0, bottom: 0 };
    }
    return VISIBLE_RECT;
  };
  window.chrome = {
    runtime: {
      lastError: null,
      onMessage: { addListener() {} },
      sendMessage() {},
    },
  };
  window.scrollTo = () => {};
  return dom;
}

function loadScanner(window) {
  window.eval(source('modules/scanner-enhanced.js'));
  return window.EnhancedScanner;
}

function loadContent(window) {
  window.eval(source('content.js'));
  return window.__aiAnswerInternals;
}

/** 给 .option 元素挂一个"切换选中"的点击监听，模拟 U校园 div.option 的语义。 */
function trackOptionClicks(doc) {
  const clicks = {};
  for (const el of doc.querySelectorAll('.option')) {
    clicks[el.id] = 0;
    el.addEventListener('click', () => {
      clicks[el.id] += 1;
      el.classList.toggle('selected');
    });
  }
  return clicks;
}

test('U校园模板：填空类都覆盖无 type input 与 contenteditable，且选择器合法', () => {
  const dom = createWindow('<div></div>');
  const doc = dom.window.document;
  const types = unipusTemplate.selectors.questionTypes;

  for (const [type, config] of Object.entries(types)) {
    if (typeof config !== 'object') continue;
    for (const [key, selector] of Object.entries(config)) {
      if (typeof selector !== 'string') continue;
      assert.doesNotThrow(
        () => doc.querySelectorAll(selector),
        `${type}.${key} 不是合法选择器: ${selector}`
      );
    }
  }

  for (const type of ['fill_blank', 'translation', 'rewrite_sentence', 'grammar_fill', 'blank']) {
    assert.match(types[type].inputs, /input:not\(\[type\]\)/, `${type} 缺少无 type input 选择器`);
    assert.match(types[type].inputs, /contenteditable/, `${type} 缺少 contenteditable 选择器`);
  }
});

test('扫描器跳过隐藏容器与 Directions 说明容器，保留真实题目', () => {
  const dom = createWindow(`
    <div class="question-common-abs-question-container" aria-hidden="true">
      <div class="ques-title">幽灵题目 A</div>
      <div class="option">A. x</div>
    </div>
    <div class="question-common-abs-question-container" style="display:none">
      <div class="ques-title">幽灵题目 B</div>
      <div class="option">A. x</div>
    </div>
    <div class="question-common-abs-choice" id="directions">
      <div class="ques-title">Directions: Read the statements and choose the best answer.</div>
      <div class="option-wrap"><div class="option">A. alpha</div></div>
      <div class="option-wrap"><div class="option">B. beta</div></div>
    </div>
    <div class="question-common-abs-choice" id="q1">
      <div class="ques-title">1. She ___ to school every day.</div>
      <div class="option-wrap"><div class="option">A. goes</div></div>
      <div class="option-wrap"><div class="option">B. go</div></div>
    </div>
  `);
  const EnhancedScanner = loadScanner(dom.window);
  const result = new EnhancedScanner().scanWithTemplate(unipusTemplate);

  assert.equal(result.success, true);
  assert.equal(result.count, 1, `只应剩 1 道真题，实际: ${result.questions.map((q) => q.text)}`);
  assert.equal(result.questions[0].element.id, 'q1');
  assert.deepEqual([...result.questions[0].options.map((option) => option.label)], ['A', 'B']);
});

test('填空空位按 DOM 顺序收集，隐藏 input 与笔记输入框都不占位', () => {
  const dom = createWindow(`
    <div class="question-common-abs-question-container" id="q1">
      <div class="question-common-abs-reply">
        <div class="ques-title">Complete the sentences.</div>
        <input type="hidden" name="csrf" value="x">
        <div class="comp-abs-input"><input class="blank-1"></div>
        <div class="pc-slier-note-container"><input class="notesSearch"></div>
        <textarea class="blank-2"></textarea>
        <div class="comp-abs-input"><input class="blank-3"></div>
        <div class="blank-4" contenteditable="true">点击选择</div>
      </div>
    </div>
  `);
  const EnhancedScanner = loadScanner(dom.window);
  const result = new EnhancedScanner().scanWithTemplate(unipusTemplate);

  assert.equal(result.count, 1);
  const question = result.questions[0];
  assert.equal(question.type, 'blank');
  const identities = question.inputs.map((input) =>
    input.element.className || input.element.tagName.toLowerCase()
  );
  assert.deepEqual([...identities], ['blank-1', 'blank-2', 'blank-3', 'blank-4']);
});

test('API 返回多个答案时按多选处理，"ABEF" 拆成单个字母', () => {
  const dom = createWindow('<div></div>');
  const internals = loadContent(dom.window);

  const choice = { type: 'choice', options: [], inputs: [] };
  const blank = { type: 'blank', options: [], inputs: [{}, {}] };
  // unipus-api 展平后的真实形状：多选是 ["A","B","E","F"] 一整组，
  // 单选/填空是 ["某个答案"]。这里两种都覆盖。
  internals.mergeApiAnswers(
    [choice, blank],
    [{ answers: ['A', 'B', 'E', 'F'] }, { answers: ['word1'] }, { answers: ['word2'] }]
  );

  assert.equal(choice.type, 'multiple');
  assert.deepEqual([...choice.answer], ['A', 'B', 'E', 'F']);
  assert.deepEqual([...blank.answer], ['word1', 'word2']);

  assert.deepEqual([...internals.splitChoiceLetters(['ABEF'])], ['A', 'B', 'E', 'F']);
  assert.deepEqual([...internals.splitChoiceLetters([['A', 'B'], 'C'])], ['A', 'B', 'C']);
  assert.deepEqual([...internals.splitChoiceLetters(['A'])], ['A']);
  // 小写英文词不能被当成字母串拆开
  assert.deepEqual([...internals.splitChoiceLetters(['goes'])], ['GOES']);
});

test('单选答案即使被多包一层数组也能按多选处理', () => {
  const dom = createWindow('<div></div>');
  const internals = loadContent(dom.window);

  const choice = { type: 'choice', options: [], inputs: [] };
  internals.mergeApiAnswers([choice], [{ answers: [['A', 'B']] }]);

  assert.equal(choice.type, 'multiple');
  assert.deepEqual([...choice.answer], ['A', 'B']);
});

test('选项中有一个已选中时，其它选项不会被误判为已选中', () => {
  const dom = createWindow(`
    <div class="question">
      <div class="option" id="o1"><input type="radio" name="q" checked> A. one</div>
      <div class="option" id="o2"><input type="radio" name="q"> B. two</div>
    </div>
  `);
  const internals = loadContent(dom.window);
  const doc = dom.window.document;

  assert.equal(internals.isOptionSelected(doc.getElementById('o1')), true);
  assert.equal(internals.isOptionSelected(doc.getElementById('o2')), false);
});

test('祖先带 active 类名不会让整题选项都被当成已选中', () => {
  const dom = createWindow(`
    <div class="swiper-slide-active">
      <div class="question">
        <div class="option" id="o1">A. one</div>
        <div class="option" id="o2">B. two</div>
      </div>
    </div>
  `);
  const internals = loadContent(dom.window);
  const doc = dom.window.document;

  assert.equal(internals.isOptionSelected(doc.getElementById('o1')), false);
});

test('填空答案会剥离 HTML、并列答案取首项，空答案不写空串', () => {
  const dom = createWindow('<div></div>');
  const internals = loadContent(dom.window);

  assert.equal(internals.pickFillVariant(['<p>ask for help</p>', 'seek help']), 'ask for help');
  assert.equal(internals.stripHtmlText('hello<br>world'), 'hello world');
  assert.equal(internals.hasUsableAnswer([]), false);
  assert.equal(internals.hasUsableAnswer(['<p></p>']), false);
  assert.equal(internals.hasUsableAnswer('A'), true);
});

test('填空题不因隐藏 input 错位，内容结尾多出来的空位留空', async () => {
  const dom = createWindow(`
    <div class="wrap">
      <input id="hidden" type="hidden" value="">
      <input id="blank1">
      <input id="blank2">
      <input id="blank3">
    </div>
  `);
  const internals = loadContent(dom.window);
  const doc = dom.window.document;

  const applied = await internals.applyFillAnswerDirectly({
    type: 'blank',
    answer: ['first', 'second'],
    inputs: [
      { element: doc.getElementById('hidden') },
      { element: doc.getElementById('blank1') },
      { element: doc.getElementById('blank2') },
      { element: doc.getElementById('blank3') },
    ],
  });

  assert.equal(applied, true);
  assert.equal(doc.getElementById('hidden').value, '');
  assert.equal(doc.getElementById('blank1').value, 'first');
  assert.equal(doc.getElementById('blank2').value, 'second');
  assert.equal(doc.getElementById('blank3').value, '');
});

test('contenteditable 空位用 textContent 写入', async () => {
  const dom = createWindow('<div id="editor" contenteditable="true">点击选择</div>');
  const internals = loadContent(dom.window);
  const editor = dom.window.document.getElementById('editor');

  await internals.fillInput(editor, 'hello world');

  assert.equal(editor.textContent, 'hello world');
});

test('值被页面框架重置时 fillInput 返回失败，不把空题标成已完成', async () => {
  const dom = createWindow('<input id="rewritten">');
  const internals = loadContent(dom.window);
  const input = dom.window.document.getElementById('rewritten');

  // 模拟受控组件：任何 input 事件都把值清空
  input.addEventListener('input', () => {
    input.value = '';
  });

  assert.equal(await internals.fillInput(input, 'hello'), false);
  assert.equal(await internals.fillInput(input, 'hello'), false);

  const question = {
    type: 'blank',
    answer: ['hello'],
    inputs: [{ element: input }],
  };
  assert.equal(await internals.applyFillAnswerDirectly(question), false);
});

test('站点自动大写时 fillInput 仍算写入成功', async () => {
  const dom = createWindow('<input id="up">');
  const internals = loadContent(dom.window);
  const input = dom.window.document.getElementById('up');

  // 模拟 U校园 这类会在 input 事件里改写值（自动大写）的受控组件
  input.addEventListener('input', () => {
    input.value = input.value.toUpperCase();
  });

  assert.equal(await internals.fillInput(input, 'hello'), true);
  assert.equal(input.value, 'HELLO');
});

test('自定义样式的隐藏 radio 只要 label 可见就算选项', () => {
  const dom = createWindow(`
    <div class="question-common-abs-question-container" id="q1">
      <div class="question-abs-material-single-choice">
        <div class="single-choice">
          <div class="ques-title">1. Pick one.</div>
          <label><input type="radio" name="q" style="display:none"> A. alpha</label>
          <label><input type="radio" name="q" style="display:none"> B. beta</label>
        </div>
      </div>
    </div>
  `);
  const EnhancedScanner = loadScanner(dom.window);
  const result = new EnhancedScanner().scanWithTemplate(unipusTemplate);

  assert.equal(result.count, 1);
  assert.deepEqual([...result.questions[0].options.map((option) => option.label)], ['A', 'B']);
  // 外层聚合容器被丢弃时，题干要跟着带到保留的那道题上
  assert.match(result.questions[0].text, /Pick one/);
});

test('单选答案返回整串 "ABEF" 时升级为多选，TRUE 这类文本答案不拆', () => {
  const dom = createWindow('<div></div>');
  const internals = loadContent(dom.window);
  const options = ['A', 'B', 'C', 'D', 'E', 'F'].map((label) => ({ label, text: label }));

  const packed = { type: 'choice', options, inputs: [] };
  internals.mergeApiAnswers([packed], [{ answers: ['ABEF'] }]);
  assert.equal(packed.type, 'multiple');
  assert.deepEqual([...packed.answer], ['A', 'B', 'E', 'F']);

  const trueFalse = {
    type: 'choice',
    options: ['A', 'B', 'C', 'D'].map((label) => ({ label, text: label })),
    inputs: [],
  };
  internals.mergeApiAnswers([trueFalse], [{ answers: ['TRUE'] }]);
  assert.equal(trueFalse.type, 'choice');
  assert.equal(trueFalse.answer, 'TRUE');
});

test('选项里的装饰性 radio 未同步时，类名标记的选中态仍然算选中', () => {
  const dom = createWindow(`
    <div class="option selected" id="o1"><input type="radio"> A. one</div>
    <div class="option" id="o2"><input type="radio"> B. two</div>
  `);
  const internals = loadContent(dom.window);
  const doc = dom.window.document;

  assert.equal(internals.isOptionSelected(doc.getElementById('o1')), true);
  assert.equal(internals.isOptionSelected(doc.getElementById('o2')), false);
});

test('翻译/改写/语法填空也会解析空位（不再恒为空）', () => {
  const dom = createWindow(`
    <div class="question-common-abs-question-container" id="q1">
      <div class="question-abs-material-translation">
        <div class="ques-title">Translate the sentence.</div>
        <textarea></textarea>
      </div>
    </div>
  `);
  const EnhancedScanner = loadScanner(dom.window);
  const result = new EnhancedScanner().scanWithTemplate(unipusTemplate);

  assert.equal(result.count, 1);
  assert.equal(result.questions[0].type, 'translation');
  assert.equal(result.questions[0].inputs.length, 1);
});

test('div.option 只点一次，多选题不会把已选中的选项点回去', async () => {
  const dom = createWindow(`
    <div class="question">
      <div class="option" id="o1">A. one</div>
      <div class="option" id="o2">B. two</div>
      <div class="option" id="o3">C. three</div>
    </div>
  `);
  const internals = loadContent(dom.window);
  const doc = dom.window.document;
  const clicks = trackOptionClicks(doc);

  const applied = await internals.applyMultipleAnswerDirectly({
    type: 'multiple',
    answer: ['A', 'C'],
    options: ['o1', 'o2', 'o3'].map((id, index) => ({
      label: 'ABC'[index],
      text: doc.getElementById(id).textContent,
      element: doc.getElementById(id),
      selector: `#${id}`,
    })),
  });

  assert.equal(applied, true);
  assert.deepEqual(clicks, { o1: 1, o2: 0, o3: 1 });
  assert.equal(doc.getElementById('o1').classList.contains('selected'), true);
  assert.equal(doc.getElementById('o3').classList.contains('selected'), true);
});

test('单选答案返回选项文本时也能命中对应选项', async () => {
  const dom = createWindow(`
    <div class="question">
      <div class="option" id="o1">A. goes</div>
      <div class="option" id="o2">B. go</div>
    </div>
  `);
  const internals = loadContent(dom.window);
  const doc = dom.window.document;
  const clicks = trackOptionClicks(doc);

  const applied = await internals.applySingleAnswerDirectly({
    type: 'single',
    answer: 'go',
    options: ['o1', 'o2'].map((id, index) => ({
      label: 'AB'[index],
      text: doc.getElementById(id).textContent,
      element: doc.getElementById(id),
      selector: `#${id}`,
    })),
  });

  assert.equal(applied, true);
  assert.deepEqual(clicks, { o1: 0, o2: 1 });
});

test('页面别处有配对题时，普通选择题不会被劫持进配对分支', async () => {
  const dom = createWindow(`
    <div class="sortable-list-wrapper">
      <div class="sequence-reply-view-item-text"><span>A. apple</span></div>
    </div>
    <div class="question-common-abs-choice" id="q1">
      <div class="option" id="o1">A. goes</div>
      <div class="option" id="o2">B. go</div>
    </div>
  `);
  const internals = loadContent(dom.window);
  const doc = dom.window.document;
  const clicks = trackOptionClicks(doc);

  const applied = await internals.applyAnswerDirectly({
    type: 'single',
    answer: 'A',
    element: doc.getElementById('q1'),
    options: ['o1', 'o2'].map((id, index) => ({
      label: 'AB'[index],
      text: doc.getElementById(id).textContent,
      element: doc.getElementById(id),
      selector: `#${id}`,
    })),
  });

  assert.equal(applied, true);
  assert.deepEqual(clicks, { o1: 1, o2: 0 }, '选择题应走选项点击，而不是配对题重排');
});
