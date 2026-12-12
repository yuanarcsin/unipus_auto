// Scanner Enhanced Module - 增强扫描器
// 使用站点模板进行题目扫描

(function () {
  "use strict";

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
      const selectors = template.selectors;

      try {
        // 获取所有题目容器
        const questionElements = document.querySelectorAll(
          selectors.questionContainer
        );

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

        // 不再做嵌套去重：U校园模板的 questionContainer 同时匹配
        // question-common-abs-choice 和 question-common-abs-question-container，
        // 两者是父子关系，之前的去重会把整道题吃掉，只剩第 1 题。
        // 可见性过滤已经能挡掉真正的幽灵题目。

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
      } else if (questionType === "fill" || questionType === "blank" || questionType === "fill_blank") {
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
      const inputs = allInputs.filter((el) => {
        if (el.getAttribute('aria-hidden') === 'true') return false;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') return false;
        // 有些站点用 display 显示自定义样式，原生 input 被缩成 0；
        // 这种情况要检查它的可见 label / 父级包装是否有尺寸。
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) return true;
        const label = el.closest('label') || el.parentElement;
        if (!label) return false;
        const lr = label.getBoundingClientRect();
        return lr.width > 0 && lr.height > 0;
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
    _parseInputs(container, typeSelectors) {
      const inputs = [];
      let inputElements = [];

      // 模板里写的 input[type='text'] 只能匹配显式带 type 属性的 input。
      // U校园新版页面的空位常是 <input> 不带 type，或者是 contenteditable。
      // 所以这里用通用选择器兜底，按 DOM 顺序合并去重。
      try {
        inputElements = Array.from(container.querySelectorAll(typeSelectors.inputs || ''));
      } catch (e) {
        console.warn('[EnhancedScanner] 模板 inputs 选择器无效:', typeSelectors?.inputs, e);
      }

      const genericSelector = [
        'input[type="text"]',
        'input:not([type])',
        'input[type="number"]',
        'textarea',
        '[contenteditable="true"]',
      ].join(', ');
      const seen = new Set(inputElements);
      try {
        container.querySelectorAll(genericSelector).forEach((el) => {
          if (!seen.has(el)) {
            seen.add(el);
            inputElements.push(el);
          }
        });
      } catch (e) { /* 通用选择器一定合法，理论上不会到这里 */ }

      // 关键：过滤隐藏的 input。U校园会在空位旁放一个隐藏 input
      // （type=hidden 或 width/height 为 0）。它一旦混进列表就会占掉
      // 第 0 位，导致所有答案整体右移一格、最后一个空没答案可填。
      inputElements = inputElements.filter((el) => {
        if (!el || el.type === 'hidden') return false;
        if (el.disabled) return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      });

      // querySelectorAll 返回文档顺序，合并后重新按 DOM 顺序排一次
      inputElements.sort((a, b) => {
        const pos = a.compareDocumentPosition(b);
        return (pos & Node.DOCUMENT_POSITION_FOLLOWING) ? -1 : 1;
      });

      inputElements.forEach((input) => {
        const selector = this._generateSelector(input);
        inputs.push({
          selector: selector,
          element: input,
        });
      });

      return inputs;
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
