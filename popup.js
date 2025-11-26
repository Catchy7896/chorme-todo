const STORAGE_KEYS = {
  todos: "todos",
  workflow: "workflowNodes",
};

const STATUS_MAP = {
  pending: "未开始",
  "in-progress": "进行中",
  done: "已完成",
};

const createWorkflowNode = (overrides = {}) => ({
  id: overrides.id ?? crypto.randomUUID(),
  name: "",
  description: "",
  status: "pending",
  owner: "",
  plannedDate: "",
  notes: "",
  issues: "",
  improvements: "",
  coverage: "",
  attachments: "",
  ...overrides,
});

const defaultWorkflowTemplate = () => [
  createWorkflowNode({ id: "req-review", name: "1. 需求评审", description: "明确范围与输出" }),
  createWorkflowNode({ id: "tech-review", name: "2. 技术评审", description: "评估实现方案" }),
  createWorkflowNode({ id: "case-review", name: "3. 测试用例评审", description: "覆盖核心场景" }),
  createWorkflowNode({ id: "test-exec", name: "4. 测试执行", description: "记录问题与 Bug" }),
  createWorkflowNode({ id: "uac", name: "5. 产品验收", description: "业务确认" }),
  createWorkflowNode({ id: "coverage", name: "6. 覆盖率检查 ≥80%", description: "填入覆盖率数字" }),
  createWorkflowNode({ id: "release-review", name: "7. 发布评审", description: "发布准备" }),
  createWorkflowNode({ id: "post-release", name: "8. 发布后回归/冒烟", description: "验证环境" }),
];

const storage = chrome?.storage?.local;

const storageGet = (keys) =>
  new Promise((resolve) => {
    if (!storage) {
      resolve({});
      return;
    }
    storage.get(keys, (result) => resolve(result || {}));
  });

const storageSet = (payload) =>
  new Promise((resolve) => {
    if (!storage) {
      resolve();
      return;
    }
    storage.set(payload, () => resolve());
  });

let todos = [];
let workflowNodes = [];
let markdownCache = "";
let currentTodoId = null;
let currentWorkflowId = null;

document.addEventListener("DOMContentLoaded", async () => {
  initTabs();
  bindModalEvents();
  await hydrateState();
  bindTodoEvents();
  bindWorkflowEvents();
  bindPinnedWindowButton();
  bindExportEvents();
});

function initTabs() {
  const tabButtons = document.querySelectorAll(".tabs button");
  const panels = document.querySelectorAll(".tab-panel");

  tabButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      tabButtons.forEach((b) => b.classList.toggle("active", b === btn));
      panels.forEach((panel) => panel.classList.toggle("active", panel.id === btn.dataset.tab));
    });
  });
}

function bindModalEvents() {
  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => toggleModal(btn.dataset.closeModal, false));
  });

  document.querySelectorAll(".modal").forEach((modal) => {
    modal.addEventListener("click", (event) => {
      if (event.target === modal) toggleModal(modal.id, false);
    });
  });
}

function toggleModal(id, show) {
  const modal = document.getElementById(id);
  if (!modal) return;
  modal.classList.toggle("show", Boolean(show));
  modal.setAttribute("aria-hidden", show ? "false" : "true");
}

function handleModalClose(id) {
  toggleModal(id, false);
  if (id === "todoModal") resetTodoFormState();
  if (id === "workflowModal") resetWorkflowFormState();
}

async function hydrateState() {
  const stored = await storageGet(Object.values(STORAGE_KEYS));
  todos = stored[STORAGE_KEYS.todos] ?? [];
  const storedWorkflow = stored[STORAGE_KEYS.workflow];
  const baseWorkflow = storedWorkflow?.length ? storedWorkflow : defaultWorkflowTemplate();
  workflowNodes = baseWorkflow.map((node) => createWorkflowNode(node));
  await storageSet({
    [STORAGE_KEYS.todos]: todos,
    [STORAGE_KEYS.workflow]: workflowNodes,
  });
  renderTodos();
  renderWorkflow();
}

function bindTodoEvents() {
  const todoForm = document.getElementById("todoForm");
  const openModalBtn = document.getElementById("openTodoModal");
  const searchInput = document.getElementById("todoSearch");
  const statusFilter = document.getElementById("statusFilter");
  const tagFilter = document.getElementById("tagFilter");
  const todoList = document.getElementById("todoList");
  const toggleFiltersBtn = document.getElementById("toggleFilters");
  const filtersPanel = document.getElementById("todoFiltersPanel");

  openModalBtn.addEventListener("click", () => openTodoModal());

  if (toggleFiltersBtn && filtersPanel) {
    toggleFiltersBtn.addEventListener("click", () => {
      const willShow = !filtersPanel.classList.contains("show");
      filtersPanel.classList.toggle("show", willShow);
      filtersPanel.setAttribute("aria-hidden", willShow ? "false" : "true");
      toggleFiltersBtn.setAttribute("aria-expanded", willShow ? "true" : "false");
    });
  }

  todoForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(todoForm);
    const title = data.get("title").trim();
    if (!title) {
      todoForm.elements.title.focus();
      return;
    }
    const existing = currentTodoId ? todos.find((todo) => todo.id === currentTodoId) : null;
    const payload = {
      id: existing?.id ?? (data.get("id") || crypto.randomUUID()),
      title,
      dueDate: data.get("dueDate") || "",
      priority: data.get("priority") || "medium",
      tags: (data.get("tags") || "")
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean),
      notes: data.get("notes")?.trim() || "",
      completed: existing?.completed ?? false,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    };

    if (existing) {
      todos = todos.map((todo) => (todo.id === existing.id ? payload : todo));
    } else {
      todos.unshift(payload);
    }

    await storageSet({ [STORAGE_KEYS.todos]: todos });
    handleModalClose("todoModal");
    renderTodos();
  });

  [searchInput, statusFilter, tagFilter].forEach((element) => {
    element.addEventListener("input", renderTodos);
    element.addEventListener("change", renderTodos);
  });

  todoList.addEventListener("change", async (event) => {
    if (!event.target.classList.contains("todo-checkbox")) return;
    const item = event.target.closest(".todo-item");
    if (!item) return;
    const { id } = item.dataset;
    todos = todos.map((todo) => (todo.id === id ? { ...todo, completed: event.target.checked } : todo));
    await storageSet({ [STORAGE_KEYS.todos]: todos });
    renderTodos();
  });

  todoList.addEventListener("click", async (event) => {
    const { target } = event;
    const item = target.closest(".todo-item");
    if (!item) return;
    const { id } = item.dataset;

    if (target.classList.contains("edit")) {
      const todo = todos.find((t) => t.id === id);
      openTodoModal(todo);
    }

    if (target.classList.contains("delete")) {
      todos = todos.filter((todo) => todo.id !== id);
      await storageSet({ [STORAGE_KEYS.todos]: todos });
      renderTodos();
    }
  });
}

function renderTodos() {
  const list = document.getElementById("todoList");
  const keyword = document.getElementById("todoSearch").value.trim().toLowerCase();
  const status = document.getElementById("statusFilter").value;
  const tagKeyword = document.getElementById("tagFilter").value.trim().toLowerCase();

  const filtered = todos.filter((todo) => {
    const matchesKeyword =
      todo.title.toLowerCase().includes(keyword) || todo.notes.toLowerCase().includes(keyword);
    const matchesStatus =
      status === "all" || (status === "done" && todo.completed) || (status === "pending" && !todo.completed);
    const matchesTag =
      !tagKeyword ||
      todo.tags.some((tag) => tag.toLowerCase().includes(tagKeyword));
    return matchesKeyword && matchesStatus && matchesTag;
  });

  list.innerHTML = "";

  if (!filtered.length) {
    list.innerHTML = '<li class="empty">暂无待办，点击“新增待办”开始记录</li>';
    return;
  }

  filtered.forEach((todo) => {
    const li = document.createElement("li");
    const classes = ["todo-item"];
    if (todo.completed) classes.push("completed");
    if (isOverdue(todo)) classes.push("overdue");
    li.className = classes.join(" ");
    li.dataset.id = todo.id;
    const metaParts = [
      todo.dueDate ? `<span>截止：${todo.dueDate}</span>` : "",
      `<span>优先级：${priorityLabel(todo.priority)}</span>`,
    ]
      .filter(Boolean)
      .join("");
    const tagHtml = todo.tags.map((tag) => `<span class="tag">${tag}</span>`).join("");
    li.innerHTML = `
      <input type="checkbox" class="todo-checkbox" ${todo.completed ? "checked" : ""} aria-label="标记完成" />
      <div class="todo-content">
        <strong>${todo.title}</strong>
        <div class="todo-meta">
          ${metaParts}${tagHtml}
        </div>
        ${todo.notes ? `<span class="note-indicator">含备注</span>` : ""}
      </div>
      <div class="todo-actions">
        <button class="ghost edit">备注</button>
        <button class="ghost delete">删除</button>
      </div>
    `;
    list.appendChild(li);
  });
}

function openTodoModal(todo = null) {
  const form = document.getElementById("todoForm");
  if (!form) return;
  form.reset();
  currentTodoId = todo?.id ?? null;
  document.getElementById("todoModalTitle").textContent = todo ? "编辑待办" : "新增待办";
  form.elements.id.value = todo?.id ?? "";
  form.elements.title.value = todo?.title ?? "";
  form.elements.dueDate.value = todo?.dueDate ?? "";
  form.elements.priority.value = todo?.priority ?? "medium";
  form.elements.tags.value = todo?.tags?.join(", ") ?? "";
  form.elements.notes.value = todo?.notes ?? "";
  toggleModal("todoModal", true);
}

function resetTodoFormState() {
  currentTodoId = null;
  const form = document.getElementById("todoForm");
  if (form) form.reset();
}

function isOverdue(todo) {
  if (todo.completed || !todo.dueDate) return false;
  return new Date(todo.dueDate) < new Date(new Date().toDateString());
}

function priorityLabel(priority) {
  switch (priority) {
    case "high":
      return "高";
    case "low":
      return "低";
    default:
      return "中";
  }
}

function bindWorkflowEvents() {
  const addBtn = document.getElementById("addWorkflowNode");
  const list = document.getElementById("workflowList");
  const workflowForm = document.getElementById("workflowForm");

  addBtn.addEventListener("click", () =>
    openWorkflowModal(createWorkflowNode({ name: `自定义节点 ${workflowNodes.length + 1}` })),
  );

  list.addEventListener("click", async (event) => {
    const card = event.target.closest(".workflow-card");
    if (!card) return;
    const { id } = card.dataset;

    if (event.target.classList.contains("edit-node")) {
      const node = workflowNodes.find((item) => item.id === id);
      openWorkflowModal(node);
    }

    if (event.target.classList.contains("remove-node")) {
      workflowNodes = workflowNodes.filter((node) => node.id !== id);
      await storageSet({ [STORAGE_KEYS.workflow]: workflowNodes });
      renderWorkflow();
    }
  });

  workflowForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(workflowForm);
    const existing = currentWorkflowId ? workflowNodes.find((node) => node.id === currentWorkflowId) : null;
    const payload = {
      id: existing?.id ?? (data.get("id") || crypto.randomUUID()),
      name: data.get("name")?.trim() || "未命名节点",
      description: data.get("description")?.trim() || "",
      owner: data.get("owner")?.trim() || "",
      plannedDate: data.get("plannedDate") || "",
      status: data.get("status") || "pending",
      coverage: data.get("coverage") || "",
      attachments: data.get("attachments")?.trim() || "",
      issues: data.get("issues")?.trim() || "",
      improvements: data.get("improvements")?.trim() || "",
      notes: data.get("notes")?.trim() || "",
    };

    if (existing) {
      workflowNodes = workflowNodes.map((node) => (node.id === existing.id ? payload : node));
    } else {
      workflowNodes.push(payload);
    }

    await storageSet({ [STORAGE_KEYS.workflow]: workflowNodes });
    handleModalClose("workflowModal");
    renderWorkflow();
  });
}

function renderWorkflow() {
  const list = document.getElementById("workflowList");
  list.innerHTML = "";

  if (!workflowNodes.length) {
    list.innerHTML = '<p class="empty">暂无流程节点</p>';
    return;
  }

  workflowNodes.forEach((node) => {
    const card = document.createElement("article");
    card.className = "workflow-card";
    card.dataset.id = node.id;
    const metaChips = [
      node.owner ? `<span>负责人：${node.owner}</span>` : "",
      node.plannedDate ? `<span>计划：${node.plannedDate}</span>` : "",
      node.coverage ? `<span>覆盖率：${node.coverage}%</span>` : "",
    ]
      .filter(Boolean)
      .join("");
    const extraInfo = [
      node.attachments ? `附件：${node.attachments}` : "",
      node.issues ? `问题：${node.issues}` : "",
      node.improvements ? `改进：${node.improvements}` : "",
      node.notes ? `备注：${node.notes}` : "",
    ]
      .filter(Boolean)
      .map((text) => `<div class="workflow-meta"><span>${text}</span></div>`)
      .join("");

    card.innerHTML = `
      <div class="workflow-summary">
        <div class="workflow-meta">
          <span class="badge ${statusBadgeClass(node.status)}">${STATUS_MAP[node.status] ?? "未开始"}</span>
          ${metaChips}
        </div>
        <strong>${node.name}</strong>
        ${node.description ? `<p>${node.description}</p>` : ""}
        ${extraInfo}
      </div>
      <div class="workflow-actions">
        <button class="ghost edit-node">编辑</button>
        <button class="ghost remove-node">删除</button>
      </div>
    `;
    list.appendChild(card);
  });
}

function bindPinnedWindowButton() {
  const btn = document.getElementById("openPinnedWindow");
  if (!btn) return;
  btn.addEventListener("click", () => {
    const url = chrome?.runtime?.getURL("pinned.html") ?? "pinned.html";
    window.open(url, "_blank", "noopener,noreferrer,width=520,height=720");
  });
}

function openWorkflowModal(node = null) {
  const form = document.getElementById("workflowForm");
  if (!form) return;
  form.reset();
  const data = node ?? { status: "pending" };
  currentWorkflowId = data?.id ?? null;
  document.getElementById("workflowModalTitle").textContent = node ? "编辑节点" : "新增节点";
  form.elements.id.value = data?.id ?? "";
  form.elements.name.value = data?.name ?? "";
  form.elements.description.value = data?.description ?? "";
  form.elements.owner.value = data?.owner ?? "";
  form.elements.plannedDate.value = data?.plannedDate ?? "";
  form.elements.status.value = data?.status ?? "pending";
  form.elements.coverage.value = data?.coverage ?? "";
  form.elements.attachments.value = data?.attachments ?? "";
  form.elements.issues.value = data?.issues ?? "";
  form.elements.improvements.value = data?.improvements ?? "";
  form.elements.notes.value = data?.notes ?? "";
  toggleModal("workflowModal", true);
}

function resetWorkflowFormState() {
  currentWorkflowId = null;
  const form = document.getElementById("workflowForm");
  if (form) form.reset();
}

function statusBadgeClass(status) {
  if (status === "done") return "done";
  if (status === "in-progress") return "in-progress";
  return "";
}

function bindExportEvents() {
  document.getElementById("generateMarkdown").addEventListener("click", () => {
    markdownCache = buildMarkdownReport();
    document.getElementById("markdownOutput").value = markdownCache;
  });

  document.getElementById("copyMarkdown").addEventListener("click", async () => {
    if (!markdownCache) markdownCache = buildMarkdownReport();
    await navigator.clipboard.writeText(markdownCache);
  });

  document.getElementById("downloadMarkdown").addEventListener("click", () => {
    if (!markdownCache) markdownCache = buildMarkdownReport();
    const blob = new Blob([markdownCache], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `workflow-report-${new Date().toISOString().slice(0, 10)}.md`;
    anchor.click();
    URL.revokeObjectURL(url);
  });
}

function buildMarkdownReport() {
  const doneNodes = workflowNodes.filter((node) => node.status === "done").length;
  const pendingNodes = workflowNodes.length - doneNodes;
  const completedTodos = todos.filter((todo) => todo.completed).length;

  const todoSection = todos
    .map(
      (todo) =>
        `- [${todo.completed ? "x" : " "}] ${todo.title}${todo.dueDate ? `（截止：${todo.dueDate}）` : ""}${
          todo.tags.length ? ` 标签：${todo.tags.join(",")}` : ""
        }${todo.notes ? `\n  > ${todo.notes}` : ""}`,
    )
    .join("\n");

  const workflowSection = workflowNodes
    .map((node, index) => {
      const meta = [
        node.owner ? `负责人：${node.owner}` : "",
        node.plannedDate ? `计划日期：${node.plannedDate}` : "",
        `状态：${STATUS_MAP[node.status] ?? "未开始"}`,
      ]
        .filter(Boolean)
        .join(" | ");

      const extras = [
        node.description ? `- 描述：${node.description}` : "",
        node.coverage ? `- 覆盖率：${node.coverage}%` : "",
        node.attachments ? `- 附件：${node.attachments}` : "",
        node.issues ? `- 问题：${node.issues}` : "",
        node.improvements ? `- 改进：${node.improvements}` : "",
        node.notes ? `- 备注：${node.notes}` : "",
      ]
        .filter(Boolean)
        .join("\n");

      return `### ${index + 1}. ${node.name}
${meta ? `${meta}\n` : ""}${extras}`;
    })
    .join("\n\n");

  return `# 工作流报告

## 任务总览
- Todo 完成：${completedTodos}/${todos.length}
- 流程完成：${doneNodes}/${workflowNodes.length}
- 待处理节点：${pendingNodes}

## TodoList 明细
${todoSection || "暂无记录"}

## 流程节点复盘
${workflowSection}
`;
}

