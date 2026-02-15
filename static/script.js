const questionInput = document.getElementById('question');
const answerDiv = document.getElementById('answer');
const submitButton = document.getElementById('submit');
const toggleModelsButton = document.getElementById('toggle-models');
const refreshModelsButton = document.getElementById('refresh-models');
const loadSelectedButton = document.getElementById('load-selected');
const selectAllModelsButton = document.getElementById('select-all-models');
const clearSelectedModelsButton = document.getElementById('clear-selected-models');
const loadStatus = document.getElementById('load-status');
const modelsPanel = document.getElementById('models-panel');
const modelsList = document.getElementById('models-list');
const availableCount = document.getElementById('available-count');
const runningCount = document.getElementById('running-count');
const availableModelsList = document.getElementById('available-models');
const runningModelsList = document.getElementById('running-models');
const tierMappingList = document.getElementById('tier-mapping-list');

let cachedModels = [];
let selectedModels = new Set();
const MAX_SELECTED_MODELS = 3;
const TIER_LABELS = ['teir_small', 'teir_median', 'tier_large'];
const SELECTED_MODELS_STORAGE_KEY = 'llm_router_selected_models_v1';
let hasInitializedSelection = false;
let hasAutoRunOnInit = false;

function getSelectedModelsInOrder() {
    return Array.from(selectedModels);
}

function loadSelectedModelsFromStorage() {
    try {
        const raw = localStorage.getItem(SELECTED_MODELS_STORAGE_KEY);
        if (!raw) {
            return [];
        }
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
        return [];
    }
}

function persistSelectedModels() {
    try {
        localStorage.setItem(
            SELECTED_MODELS_STORAGE_KEY,
            JSON.stringify(getSelectedModelsInOrder())
        );
    } catch (error) {
        // Ignore storage errors to avoid blocking normal usage.
    }
}

function restoreSelectedModels(availableNames) {
    const stored = loadSelectedModelsFromStorage();
    const restored = stored
        .filter((name) => availableNames.has(name))
        .slice(0, MAX_SELECTED_MODELS);
    selectedModels = new Set(restored);
    persistSelectedModels();
}

function renderTierMapping() {
    if (!tierMappingList) {
        return;
    }

    const selected = getSelectedModelsInOrder();
    tierMappingList.textContent = '';

    TIER_LABELS.forEach((label, index) => {
        const item = document.createElement('li');
        item.textContent = `${label}: ${selected[index] || 'not selected'}`;
        tierMappingList.appendChild(item);
    });
}

function updateSelectionGuidance() {
    const selected = getSelectedModelsInOrder();
    renderTierMapping();

    if (selected.length === 0) {
        loadStatus.textContent = '';
        return;
    }

    const first = selected[0] || 'not selected';
    const second = selected[1] || 'not selected';
    const third = selected[2] || 'not selected';
    loadStatus.textContent =
        `Selection order: 1st(teir_small)=${first}, 2nd(teir_median)=${second}, 3rd(tier_large)=${third}.`;
}

function setAnswerError(message) {
    answerDiv.className = 'answer error-message';
    answerDiv.textContent = message;
}

function setAnswer(model, routingReason, answer) {
    answerDiv.className = 'answer';
    answerDiv.textContent = '';

    const routeIndicator = document.createElement('div');
    routeIndicator.className = 'route-indicator';
    routeIndicator.textContent = `Routed to: ${model}`;

    const modelName = document.createElement('div');
    modelName.className = 'model-name';
    modelName.textContent = `Why this model: ${routingReason || 'No routing reason returned.'}`;

    const modelAnswer = document.createElement('div');
    modelAnswer.className = 'model-answer';
    modelAnswer.textContent = answer;

    answerDiv.appendChild(routeIndicator);
    answerDiv.appendChild(modelName);
    answerDiv.appendChild(modelAnswer);
}

function formatSize(size) {
    if (typeof size !== 'number') {
        return 'Unknown';
    }
    return `${(size / 1e9).toFixed(2)} GB`;
}

function renderModels(models) {
    modelsList.textContent = '';
    const selectedOrder = getSelectedModelsInOrder();

    if (!models || models.length === 0) {
        const empty = document.createElement('p');
        empty.textContent = 'No models available.';
        modelsList.appendChild(empty);
        return;
    }

    models.forEach((model) => {
        const card = document.createElement('label');
        card.className = 'model-card';

        const header = document.createElement('div');
        header.className = 'model-card-header';

        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.value = model.name;
        checkbox.className = 'model-check';
        checkbox.checked = selectedModels.has(model.name);
        checkbox.disabled = !selectedModels.has(model.name) && selectedModels.size >= MAX_SELECTED_MODELS;
        checkbox.addEventListener('change', () => {
            if (checkbox.checked) {
                if (selectedModels.size >= MAX_SELECTED_MODELS) {
                    checkbox.checked = false;
                    loadStatus.textContent =
                        'Select only 3 models: 1st=teir_small, 2nd=teir_median, 3rd=tier_large.';
                    return;
                }
                selectedModels.add(model.name);
            } else {
                selectedModels.delete(model.name);
            }

            persistSelectedModels();
            renderModels(cachedModels);
            updateSelectionGuidance();
        });

        const title = document.createElement('h3');
        title.textContent = model.name;

        const status = document.createElement('span');
        status.className = model.running ? 'status running' : 'status stopped';
        status.textContent = model.running ? 'Running' : 'Not running';

        const tierIndex = selectedOrder.indexOf(model.name);
        if (tierIndex !== -1) {
            const tierBadge = document.createElement('span');
            tierBadge.className = 'tier-badge';
            tierBadge.textContent = TIER_LABELS[tierIndex];
            header.appendChild(tierBadge);
        }

        header.appendChild(checkbox);
        header.appendChild(title);
        header.appendChild(status);

        const size = document.createElement('p');
        size.textContent = `Size: ${formatSize(model.size)}`;

        const modified = document.createElement('p');
        if (model.modified_at) {
            modified.textContent = `Modified: ${new Date(model.modified_at).toLocaleString()}`;
        } else {
            modified.textContent = 'Modified: Unknown';
        }

        card.appendChild(header);
        card.appendChild(size);
        card.appendChild(modified);
        modelsList.appendChild(card);
    });
}

function renderSummaryLists(models) {
    const available = Array.isArray(models) ? models : [];
    const running = available.filter((model) => model.running);

    availableCount.textContent = String(available.length);
    runningCount.textContent = String(running.length);

    availableModelsList.textContent = '';
    runningModelsList.textContent = '';

    if (available.length === 0) {
        const none = document.createElement('li');
        none.textContent = 'None';
        availableModelsList.appendChild(none);
    } else {
        available.forEach((model) => {
            const item = document.createElement('li');
            item.textContent = model.name;
            availableModelsList.appendChild(item);
        });
    }

    if (running.length === 0) {
        const none = document.createElement('li');
        none.textContent = 'None';
        runningModelsList.appendChild(none);
    } else {
        running.forEach((model) => {
            const item = document.createElement('li');
            item.textContent = model.name;
            runningModelsList.appendChild(item);
        });
    }
}

async function fetchModels() {
    loadStatus.textContent = '';

    try {
        const response = await fetch('/api/models/status');
        const data = await response.json();

        if (!response.ok || data.error || data.detail) {
            renderSummaryLists([]);
            modelsList.textContent = data.detail || data.error || `Failed to fetch models (HTTP ${response.status}).`;
            return;
        }

        cachedModels = data.models || [];
        const names = new Set(cachedModels.map((model) => model.name));
        if (!hasInitializedSelection) {
            restoreSelectedModels(names);
            hasInitializedSelection = true;
        } else {
            selectedModels = new Set(Array.from(selectedModels).filter((name) => names.has(name)));
            persistSelectedModels();
        }

        renderSummaryLists(cachedModels);
        renderModels(cachedModels);
        updateSelectionGuidance();

        if (!hasAutoRunOnInit) {
            hasAutoRunOnInit = true;
            if (selectedModels.size === MAX_SELECTED_MODELS) {
                loadStatus.textContent = 'Auto-running previously selected models...';
                await loadSelectedModels({ autoRun: true });
            }
        }
    } catch (error) {
        console.error('Error fetching models:', error);
        renderSummaryLists([]);
        modelsList.textContent = 'An unexpected error occurred while fetching models.';
    }
}

async function askQuestion() {
    const question = questionInput.value.trim();
    const selected = getSelectedModelsInOrder();

    if (!question) {
        setAnswerError('Please enter a question.');
        return;
    }

    answerDiv.className = 'answer';
    answerDiv.textContent = '';

    const routeIndicator = document.createElement('div');
    routeIndicator.className = 'route-indicator';
    routeIndicator.textContent = 'Routed to: deciding...';

    const modelName = document.createElement('div');
    modelName.className = 'model-name';
    modelName.textContent = 'Why this model: deciding...';

    const streamStatus = document.createElement('div');
    streamStatus.className = 'model-name';
    streamStatus.textContent = 'Status: connecting... 0s';

    const modelAnswer = document.createElement('div');
    modelAnswer.className = 'model-answer';
    modelAnswer.textContent = '';

    answerDiv.appendChild(routeIndicator);
    answerDiv.appendChild(modelName);
    answerDiv.appendChild(streamStatus);
    answerDiv.appendChild(modelAnswer);

    const startedAt = Date.now();
    let sawFirstToken = false;
    const heartbeat = setInterval(() => {
        const elapsed = Math.floor((Date.now() - startedAt) / 1000);
        streamStatus.textContent = sawFirstToken
            ? `Status: streaming... ${elapsed}s`
            : `Status: waiting for first token... ${elapsed}s`;
    }, 500);

    try {
        const response = await fetch('/api/ask/stream', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ question, selected_models: selected })
        });

        if (!response.ok) {
            const data = await response.json();
            clearInterval(heartbeat);
            setAnswerError(data.detail || data.error || `Request failed (HTTP ${response.status}).`);
            return;
        }

        if (!response.body) {
            clearInterval(heartbeat);
            setAnswerError('Streaming is not supported by this browser.');
            return;
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let sawDone = false;

        while (true) {
            const { value, done } = await reader.read();
            if (done) {
                break;
            }

            buffer += decoder.decode(value, { stream: true });
            buffer = buffer.replace(/\r\n/g, '\n');

            let boundary = buffer.indexOf('\n\n');
            while (boundary !== -1) {
                const rawEvent = buffer.slice(0, boundary).trim();
                buffer = buffer.slice(boundary + 2);

                if (rawEvent) {
                    const dataLines = rawEvent
                        .split('\n')
                        .filter((line) => line.startsWith('data:'))
                        .map((line) => line.slice(5).trim())
                        .join('');

                    if (dataLines) {
                        const event = JSON.parse(dataLines);
                        if (event.type === 'meta') {
                            routeIndicator.textContent = `Routed to: ${event.model || 'Unknown'}`;
                            modelName.textContent =
                                `Why this model: ${event.routing_reason || 'No routing reason returned.'}`;
                        } else if (event.type === 'delta') {
                            sawFirstToken = true;
                            modelAnswer.textContent += event.content || '';
                        } else if (event.type === 'error') {
                            clearInterval(heartbeat);
                            setAnswerError(event.detail || 'Streaming error.');
                            return;
                        } else if (event.type === 'done') {
                            sawDone = true;
                        }
                    }
                }

                boundary = buffer.indexOf('\n\n');
            }
        }

        clearInterval(heartbeat);
        const totalSeconds = Math.floor((Date.now() - startedAt) / 1000);
        streamStatus.textContent = `Status: complete in ${totalSeconds}s`;
        if (!sawDone && modelAnswer.textContent.trim() === '') {
            setAnswerError('No answer content received.');
        }
    } catch (error) {
        clearInterval(heartbeat);
        console.error('Error:', error);
        setAnswerError('An error occurred while fetching the answer.');
    }
}

async function loadSelectedModels(options = {}) {
    const autoRun = Boolean(options.autoRun);
    const selected = getSelectedModelsInOrder();
    if (selected.length !== MAX_SELECTED_MODELS) {
        loadStatus.textContent = 'Select exactly 3 models in order before loading.';
        return;
    }

    loadStatus.textContent = 'Loading selected models...';

    try {
        const response = await fetch('/api/models/load', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ models: selected, keep_alive: '30m' })
        });

        const data = await response.json();

        if (!response.ok || data.error || data.detail) {
            loadStatus.textContent = data.detail || data.error || `Failed to load models (HTTP ${response.status}).`;
            return;
        }

        const loadedCount = Array.isArray(data.loaded) ? data.loaded.length : 0;
        const failedCount = data.failed ? Object.keys(data.failed).length : 0;
        const runningCountAfter = Array.isArray(data.running) ? data.running.length : 0;
        const loadedNames = Array.isArray(data.loaded) && data.loaded.length > 0
            ? data.loaded.join(', ')
            : 'none';
        const failedNames = data.failed && Object.keys(data.failed).length > 0
            ? Object.keys(data.failed).join(', ')
            : 'none';

        if (autoRun) {
            loadStatus.textContent =
                `Auto-run complete. Requested ${selected.length}. Loaded ${loadedCount}. ` +
                `Running now ${runningCountAfter}. Loaded: ${loadedNames}. Failed: ${failedNames}.`;
        } else {
            loadStatus.textContent =
                `Requested ${selected.length}. Loaded ${loadedCount}. Running now ${runningCountAfter}. ` +
                `Loaded: ${loadedNames}. Failed: ${failedNames}.`;
        }

        await fetchModels();
    } catch (error) {
        console.error('Error loading models:', error);
        loadStatus.textContent = 'Unexpected error while loading models.';
    }
}

submitButton.addEventListener('click', askQuestion);
questionInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        askQuestion();
    }
});

toggleModelsButton.addEventListener('click', () => {
    modelsPanel.classList.toggle('hidden');
    if (modelsPanel.classList.contains('hidden')) {
        toggleModelsButton.textContent = 'Show Available Models';
    } else {
        toggleModelsButton.textContent = 'Hide Available Models';
        fetchModels();
    }
});

refreshModelsButton.addEventListener('click', fetchModels);
loadSelectedButton.addEventListener('click', loadSelectedModels);
selectAllModelsButton.addEventListener('click', () => {
    selectedModels.clear();
    cachedModels.slice(0, MAX_SELECTED_MODELS).forEach((model) => selectedModels.add(model.name));
    if (cachedModels.length > MAX_SELECTED_MODELS) {
        loadStatus.textContent = 'Auto-selected first 3 models only.';
    }
    persistSelectedModels();
    renderModels(cachedModels);
    updateSelectionGuidance();
});
clearSelectedModelsButton.addEventListener('click', () => {
    selectedModels.clear();
    persistSelectedModels();
    renderModels(cachedModels);
    loadStatus.textContent = '';
    renderTierMapping();
});

document.addEventListener('DOMContentLoaded', fetchModels);
