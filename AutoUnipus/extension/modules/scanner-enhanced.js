// Scanner Enhanced Module - 增强扫描器
// 使用站点模板进行题目扫描

(function () {
  "use strict";

  // 通用输入元素选择器。模板里写 input[type='text'] 只能匹配显式带 type 属性的
  // input，而 U校园新版空位常是 <input> 不带 type，或 contenteditable 的 div。
  const GENERIC_INPUT_SELECTOR = [
    'input[type="text"]',
    'input:not([type])',
    'input[type="number"]',
    'textarea',
    '[contenteditable="true"]',
  ].join(', ');

  class EnhancedScanner {
    constructor() {
      this.questions = [];
    }

    /**
     * 使用模板扫描题目
     * @param {Object} template 站点模板
     * @returns {Object} 扫描结果 { success: boolean, questions: Array, count: number }
     */
    scanWithTemplate(template) {
      console.log("[EnhancedScanner] 开始使用模板扫描:", template.siteName);

      this.questions = [];
      this._excludeSelector = template.excludeContainers || null;
      const selectors = template.selectors;

      try {
        // 获取所有题目容器
        const questionElements = Array.from(
          document.querySelectorAll(selectors.questionContainer)
        );

        // 不再做嵌套容器去重：U校园模板的 questionContainer 同时匹配
        // question-common-abs-choice 和 question-common-abs-question-container，
        // 两者是父子关系，去重会把整道题吃掉、只剩第 1 题（见 Issue #3）。
        // 真正的幽灵题目靠下面的可见性过滤与「无选项无填空」过滤解决。

        if (questionElements.length === 0) {
          console.warn("[EnhancedScanner] 未找到题目容器");
          return { success: false, questions: [], count: 0 };
        }

        console.log(
          `[EnhancedScanner] 找到 ${questionElements.length} 个题目容器`
        );

        // 过滤"幽灵题目"：display:none / visibility:hidden / 尺寸为 0 的容器，
        // 以及被 aria-hidden 标记的容器。它们会占掉题目序号导致答案错位。
        const visibleElements = Array.from(questionElements).filter((el) => {
          if (el.getAttribute('aria-hidden') === 'true') return false;
          const cs = getComputedStyle(el);
          // 不查 opacity：淡入动画/父级 opacity 会继承成 0，容易误伤正常题目；
          // display:none 和 visibility:hidden 才是可靠的隐藏信号。
          if (cs.display === 'none' || cs.visibility === 'hidden') return false;
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        });
        if (visibleElements.length !== questionElements.length) {
          console.log(`[EnhancedScanner] 过滤了 ${questionElements.length - visibleElements.length} 个不可见题目容器`);
        }

        // 遍历每个题目
        visibleElements.forEach((element, index) => {
          const question = this._parseQuestionWithTemplate(
            element,
            index,
            template
          );
          if (question) {
            this.questions.push(question);
          }
        });

        // 去掉「聚合外层」容器：有些外层元素把子题整个包进来，自己
        // 既不承载题干也不承载答题元素，只是布局容器。它会被同一题的
        // 内外两层各扫一次，多出来的那一道会让后面所有答案错位。
        //
        // 判定依据是「内容归属」，不是纯粹的 DOM 嵌套：只有当本题的
        // 选项/空位**全部**落在它内部另一道已解析的题目里时，才认为它
        // 是聚合外层。真正承载答题元素的外层会保留，所以不会像
        // 「只保留最内层」那样把整道题吃掉（Issue #3 的教训）。
        this.questions = this._dropAggregateContainers(this.questions);

        console.log(
          `[EnhancedScanner] 扫描完成，解析成功 ${this.questions.length} 道题`
        );

        return {
          success: this.questions.length > 0,
          questions: this.questions,
          count: this.questions.length,
        };
      } catch (error) {
        console.error("[EnhancedScanner] 扫描失败:", error);
        return {
          success: false,
          questions: [],
          count: 0,
          error: error.message,
        };
      }
    }

    /**
     * 去掉只包住子题的聚合外层容器
     * @private
     */
    _dropAggregateContainers(questions) {
      const answerElements = questions.map((question) => {
        const elements = new Set();
        (question.options || []).forEach((option) => {
          if (option.element) elements.add(option.element);
        });
        (question.inputs || []).forEach((input) => {
          if (input.element) elements.add(input.element);
        });
        return elements;
      });

      const dropped = new Set();

      questions.forEach((question, index) => {
        const mine = answerElements[index];
        if (!question.element || mine.size === 0) return;

        const innerIndexes = questions
          .map((_, other) => other)
          .filter(
            (other) =>
              other !== index &&
              questions[other].element &&
              question.element !== questions[other].element &&
              question.element.contains(questions[other].element)
          );
        if (innerIndexes.length === 0) return;

        const allCovered = Array.from(mine).every((element) =>
          innerIndexes.some((other) => answerElements[other].has(element))
        );
        if (!allCovered) return;

        // 题干一般挂在外层容器上，保留内部题时要把题干带过去，
        // 否则 AI 兜底的 prompt 里题目文本会变成空串。
        const kept = questions[innerIndexes[0]];
        if (kept && !kept.text && question.text) {
          kept.text = question.text;
        }
        console.log(
          "[EnhancedScanner] 跳过聚合外层容器:",
          (question.text || "").substring(0, 30)
        );
        dropped.add(index);
      });

      return questions.filter((_, index) => !dropped.has(index));
    }

    /**
     * 使用模板解析单个题目
     * @private
     */
    _parseQuestionWithTemplate(element, index, template) {
      const selectors = template.selectors;
      const questionTypes = selectors.questionTypes;

      // 确定题目类型
      let questionType = null;
      let typeSelectors = null;

      if (selectors.questionTypes.detectByAttribute) {
        // 通过属性判断类型
        const attrName = selectors.questionTypes.detectByAttribute;
        const typeValue = element.getAttribute(attrName);

        // 查找匹配的类型
        for (const [type, config] of Object.entries(questionTypes)) {
          if (type === "detectByAttribute") continue;
          if (config.typeValue === typeValue) {
            questionType = type;
            typeSelectors = config;
            break;
          }
        }
      } else {
        // 通过选择器判断类型（检查容器自身或子元素）
        const typeKeys = Object.keys(questionTypes).filter(k => k !== 'detectByAttribute' && k !== 'detectByClass' && typeof questionTypes[k] === 'object');
        for (const type of typeKeys) {
          const config = questionTypes[type];
          const sel = config.container;
          if (!sel) continue;
          if (element.matches(sel) || element.querySelector(sel)) {
            questionType = type;
            typeSelectors = config;
            break;
          }
        }
      }

      if (!questionType) {
        console.warn("[EnhancedScanner] 无法确定题目类型:", element.className);
        return null;
      }

      // 多选修正：容器带 multipleChoice（或 internal 类名含 multiple）时按多选处理
      const containerCls =
        typeof element.className === "string" ? element.className : "";
      const isMultiple =
        /multipleChoice|multiple-choice|question-type-multiple/i.test(containerCls) ||
        Boolean(element.querySelector(".multipleChoice, [class*='multipleChoice']"));
      if (isMultiple && questionType !== "banked_cloze" && questionType !== "dropdown_select") {
        questionType = "multiple";
        typeSelectors =
          (questionTypes && questionTypes.multiple_choice) || typeSelectors;
      }

      // 构建题目对象
      const question = {
        index: index,
        type: questionType,
        text: "",
        options: [],
        inputs: [],
        answered: false,
        element: element,
      };

      // 提取题目文本
      const titleElement = element.querySelector(typeSelectors.title);
      if (titleElement) {
        question.text = this._cleanText(titleElement.textContent);
      }

      // 根据类型提取选项或输入框
      if (questionType === "single" || questionType === "multiple" || questionType === "choice" || questionType === "single_choice" || questionType === "multiple_choice" || questionType === "blank_choice") {
        question.options = this._parseOptions(element, typeSelectors, template);
      } else if (questionType === "banked_cloze") {
        // 提取词库
        if (typeSelectors.wordBank) {
          const wordBankEl = element.querySelector(typeSelectors.wordBank);
          if (wordBankEl) {
            const wordEls = wordBankEl.querySelectorAll(typeSelectors.wordOptions);
            question.wordBank = Array.from(wordEls).map(el => el.textContent.trim()).filter(w => w);
          }
        }
        question.inputs = this._parseInputs(element, { inputs: typeSelectors.blanks });
      } else if (questionType === "dropdown_select") {
        // 下拉题的空位是 .user-answer 这类 span，不是 input，
        // 必须关掉通用 input 兜底，否则会把别的输入框塞进空位列表
        question.inputs = this._parseInputs(element, typeSelectors, { genericFallback: false });
      } else if (
        questionType === "fill" ||
        questionType === "blank" ||
        questionType === "fill_blank" ||
        questionType === "translation" ||
        questionType === "rewrite_sentence" ||
        questionType === "grammar_fill"
      ) {
        // 翻译 / 改写 / 语法填空同样是"空位列表"，之前漏在这条分支外，
        // 导致这些题型 inputs 恒为空、永远填不进去（还会让答案错位）。
        question.inputs = this._parseInputs(element, typeSelectors);
      }

      // 过滤聚合容器（选项数异常多的不是单题，跳过）
      if (question.options && question.options.length > 10) {
        console.log(`[EnhancedScanner] 跳过聚合容器（${question.options.length}个选项）`);
        return null;
      }

      // 过滤"伪题目"：Directions/说明文字所在的容器也会命中 questionContainer，
      // 但它既没有选项也没有填空框。把它当成题目会占掉题号导致全部错位。
      const hasOptions = question.options && question.options.length > 0;
      const hasInputs = question.inputs && question.inputs.length > 0;
      if (!hasOptions && !hasInputs) {
        console.log(`[EnhancedScanner] 跳过非题目容器（无选项无填空）:`, question.text.substring(0, 50));
        return null;
      }
      // 题干以 Directions / Instructions 开头的一律不是题目。
      // 这种容器常把下面所有子题的选项都包进来，"有选项"也不能作为题目依据。
      if (/^(directions?|instructions?)\s*[:：]/i.test(question.text)) {
        console.log(`[EnhancedScanner] 跳过说明文字容器:`, question.text.substring(0, 50));
        return null;
      }

      console.log(
        `[EnhancedScanner] 题目${index + 1} [${questionType}]:`,
        question.text.substring(0, 30) + "...",
        `options:${question.options?.length || 0} inputs:${question.inputs?.length || 0} wordBank:${question.wordBank?.length || 0}`
      );

      return question;
    }

    /**
     * 解析选项
     * @private
     */
    _parseOptions(container, typeSelectors, template) {
      const options = [];

      // 直接查找所有 input 元素；过滤隐藏选项，否则隐藏项会占掉
      // 一个字母位（A/B/C…），导致答案和可见选项错位。
      const allInputs = Array.from(container.querySelectorAll(typeSelectors.optionInput));
      const exclude = this._getExcludeSelector(typeSelectors);
      const inputs = allInputs.filter((el) => {
        if (el.getAttribute('aria-hidden') === 'true') return false;
        // 笔记 / 答案标记区里的 .option 不算本题选项
        if (exclude && typeof el.closest === 'function' && el.closest(exclude)) return false;

        // 自定义样式的选择题常把原生 radio 隐藏起来，只显示 label。
        // 所以「input 本身不可见」不等于「选项不可见」：只要 input 自己
        // 或它的 label/包装可见，这个选项就要保留。
        const isVisible = (node) => {
          if (!node) return false;
          const cs = getComputedStyle(node);
          if (cs.display === 'none' || cs.visibility === 'hidden') return false;
          const rect = node.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        };
        if (isVisible(el)) return true;
        const wrapper = el.closest('label') || el.parentElement;
        return isVisible(wrapper);
      });
      inputs.forEach((input, idx) => {
        // 查找关联的 label 文本
        let labelEl = null;
        if (typeSelectors.optionLabel) {
          labelEl = input.closest(typeSelectors.optionLabel) ||
                    (input.id ? container.querySelector(`label[for="${input.id}"]`) : null) ||
                    input.parentElement;
        } else {
          labelEl = (input.id ? container.querySelector(`label[for="${input.id}"]`) : null) ||
                    input.closest('label') ||
                    input.parentElement;
        }
        let optionText = labelEl ? labelEl.textContent.trim() : '';

        // 提取选项字母
        let optionLabel = String.fromCharCode(65 + idx);

        if (typeSelectors.optionLabelPattern && optionText) {
          const pattern = new RegExp(typeSelectors.optionLabelPattern);
          const match = optionText.match(pattern);
          if (match && match[1]) {
            optionLabel = match[1];
            optionText = optionText.substring(match[0].length).trim();
          }
        }

        const selector = this._generateSelector(input, template);
        options.push({
          label: optionLabel,
          text: optionText,
          selector: selector,
          element: input,
        });
      });

      return options;
    }

    /**
     * 解析输入框
     * @private
     */
    _parseInputs(container, typeSelectors, options) {
      const inputs = [];
      const genericFallback = !options || options.genericFallback !== false;
      if (!typeSelectors || !typeSelectors.inputs) return inputs;

      // 排除标记出来的非题目输入框（笔记搜索框、高亮输入、答题面板本身）
      const exclude = this._getExcludeSelector(typeSelectors);

      const candidates = [];
      // 1) 模板声明的选择器
      try {
        candidates.push(...Array.from(container.querySelectorAll(typeSelectors.inputs)));
      } catch (e) {
        console.warn('[EnhancedScanner] 模板 inputs 选择器无效:', typeSelectors.inputs, e);
      }
      // 2) 通用选择器兜底（下拉题关闭：它的空位不是 input）
      if (genericFallback) {
        candidates.push(...Array.from(container.querySelectorAll(GENERIC_INPUT_SELECTOR)));
      }

      // 去重：同一个元素被多个选择器命中时只保留一次
      const seen = new Set();
      const unique = [];
      for (const el of candidates) {
        if (!el || seen.has(el)) continue;
        seen.add(el);
        unique.push(el);
      }

      // 合并后重新按 DOM 顺序排一次，保证答案与空位顺序一致
      // （4 = DOCUMENT_POSITION_FOLLOWING，2 = DOCUMENT_POSITION_PRECEDING）
      unique.sort((a, b) => {
        if (typeof a.compareDocumentPosition !== "function") return 0;
        const pos = a.compareDocumentPosition(b);
        if (pos & 4) return -1;
        if (pos & 2) return 1;
        return 0;
      });

      // 下拉题的空位常被两个 selector 同时命中父子节点
      // （.ant-dropdown-trigger 里套 .user-answer，或反过来），
      // 一个空位会算成两个、答案整体错位。
      // 优先认模板声明的 clickTarget（真正的点击目标），其次只保留外层。
      const preferredSelector =
        typeof typeSelectors.clickTarget === "string" &&
        /^[.#\[]/.test(typeSelectors.clickTarget)
          ? typeSelectors.clickTarget
          : null;
      const matchesPreferred = (el) => {
        if (!preferredSelector || typeof el.matches !== "function") return false;
        try {
          return el.matches(preferredSelector);
        } catch (e) {
          return false;
        }
      };

      const visibleCandidates = unique.filter((el) => {
        const isFormField =
          String(el.tagName || "").toUpperCase() === "INPUT" ||
          String(el.tagName || "").toUpperCase() === "TEXTAREA";
        if (isFormField) return true;
        if (matchesPreferred(el)) return true;
        // 被真正的点击目标包住的外层（.user-answer 包 .ant-dropdown-trigger）
        if (unique.some((other) => other !== el && matchesPreferred(other) && el.contains(other))) {
          return false;
        }
        return !unique.some((other) => other !== el && el.contains && el.contains(other));
      });

      for (const el of visibleCandidates) {
        if (el.disabled || el.readOnly) continue;
        if (exclude && typeof el.closest === "function" && el.closest(exclude)) continue;

        const tag = String(el.tagName || "").toUpperCase();
        const isFormField =
          tag === "INPUT" ||
          tag === "TEXTAREA" ||
          el.isContentEditable === true ||
          (typeof el.getAttribute === "function" &&
            el.getAttribute("contenteditable") === "true");

        if (isFormField) {
          // 关键：过滤隐藏的 input。U校园会在空位旁放一个隐藏 input
          // （type=hidden 或尺寸为 0）。它一旦混进列表就会占掉第 0 位，
          // 导致所有答案整体右移一格、最后一个空没答案可填。
          if (el.type === "hidden") continue;
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;
        }

        inputs.push({
          selector: this._generateSelector(el),
          element: el,
        });
      }

      return inputs;
    }

    /**
     * 取排除选择器（模板顶层 excludeContainers）
     * @private
     */
    _getExcludeSelector(typeSelectors) {
      if (typeSelectors && typeSelectors.__exclude) return typeSelectors.__exclude;
      return this._excludeSelector || null;
    }

    /**
     * 生成元素的精确CSS选择器
     * @private
     */
    _generateSelector(element, template) {
      // 优先级1: ID选择器
      if (element.id) {
        return `#${element.id}`;
      }

      // 优先级2: name属性选择器
      if (element.name) {
        const tagName = element.tagName.toLowerCase();
        if (element.type) {
          return `${tagName}[name="${element.name}"][type="${element.type}"]`;
        }
        return `${tagName}[name="${element.name}"]`;
      }

      // 优先级3: 唯一属性选择器
      const uniqueAttrs = ["data-id", "data-index", "data-value"];
      for (const attr of uniqueAttrs) {
        if (element.hasAttribute(attr)) {
          const value = element.getAttribute(attr);
          return `${element.tagName.toLowerCase()}[${attr}="${value}"]`;
        }
      }

      // 优先级4: class + nth-child
      if (element.className) {
        const parent = element.parentElement;
        if (parent) {
          const siblings = Array.from(parent.children);
          const index = siblings.indexOf(element) + 1;
          const className = element.className.split(" ")[0];
          return `.${className}:nth-child(${index})`;
        }
      }

      // 后备: 生成完整路径
      return this._getFullPath(element);
    }

    /**
     * 获取元素的完整路径
     * @private
     */
    _getFullPath(element) {
      const path = [];
      let current = element;

      while (current && current.nodeType === Node.ELEMENT_NODE) {
        let selector = current.tagName.toLowerCase();

        if (current.id) {
          selector = `#${current.id}`;
          path.unshift(selector);
          break;
        }

        if (current.className) {
          const classList = current.className.trim().split(/\s+/);
          if (classList.length > 0 && classList[0]) {
            selector += `.${classList[0]}`;
          }
        }

        const parent = current.parentElement;
        if (parent) {
          const siblings = Array.from(parent.children).filter(
            (e) => e.tagName === current.tagName
          );
          if (siblings.length > 1) {
            const index = siblings.indexOf(current) + 1;
            selector += `:nth-of-type(${index})`;
          }
        }

        path.unshift(selector);
        current = parent;

        // 限制路径深度
        if (path.length > 5) break;
      }

      return path.join(" > ");
    }

    /**
     * 清理文本
     * @private
     */
    _cleanText(text) {
      return text
        .replace(/\s+/g, " ")
        .replace(/[\r\n]+/g, " ")
        .trim()
        .substring(0, 1000);
    }

    /**
     * 获取扫描结果
     */
    getQuestions() {
      return this.questions;
    }
  }

  // 导出到全局
  window.EnhancedScanner = EnhancedScanner;

  console.log("[EnhancedScanner] 模块已加载 v2.1");
})();
