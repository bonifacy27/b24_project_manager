<?php

declare(strict_types=1);

namespace ProjectManager;

use JsonException;
use RuntimeException;

final class JiraClient
{
    /** @var array<string, mixed> */
    private array $diagnostics = [];
    private ?string $requestTypeFieldId = null;

    public function checkProject(string $key): void
    {
        $project = $this->request('GET', '/rest/api/2/project/' . rawurlencode($key));
        if (($project['key'] ?? '') !== $key) {
            throw new \InvalidArgumentException('Проверьте актуальный ключ проекта Jira.');
        }
    }

    public function __construct(private readonly array $config)
    {
        if (!empty($this->config['credentials_error'])) {
            throw new RuntimeException('Не удалось получить учётные данные Jira: ' . $this->config['credentials_error']);
        }
        foreach (['base_url', 'username', 'password'] as $key) {
            if (empty($this->config[$key])) {
                throw new RuntimeException('Интеграция с Jira не настроена: отсутствует параметр ' . $key . '.');
            }
        }
        $password = (string) $this->config['password'];
        $this->diagnostics = [
            'baseUrl' => (string) $this->config['base_url'],
            'username' => (string) $this->config['username'],
            // Never send a reusable password to a browser. Length and a short
            // fingerprint are enough to verify which constant was decoded.
            'password' => str_repeat('•', min(strlen($password), 12)),
            'passwordLength' => strlen($password),
            'passwordFingerprint' => substr(hash('sha256', $password), 0, 12),
        ];
    }

    /** @return array<string, mixed> */
    public function getDiagnostics(): array
    {
        return $this->diagnostics;
    }

    /** @return array{issues: list<array<string, mixed>>, total: int} */
    public function search(string $jql, int $pageSize = 100): array
    {
        $pageSize = min(max($pageSize, 1), 100);
        $startAt = 0;
        $total = 0;
        $issues = [];
        $requestTypeFieldId = $this->getRequestTypeFieldId();
        $requestedFields = 'summary,description,status,priority,reporter,assignee,created,updated,resolutiondate,duedate,issuetype,project,comment,issuelinks,components';
        if ($requestTypeFieldId !== '') {
            $requestedFields .= ',' . $requestTypeFieldId;
        }

        do {
            $response = $this->request('GET', '/rest/api/2/search', [
                'jql' => $jql,
                'startAt' => $startAt,
                'maxResults' => $pageSize,
                'fields' => $requestedFields,
            ]);
            $page = is_array($response['issues'] ?? null) ? $response['issues'] : [];
            $issues = [...$issues, ...$page];
            $total = (int) ($response['total'] ?? count($issues));
            $startAt += count($page);
        } while ($page !== [] && $startAt < $total);

        return [
            'issues' => array_map(fn (array $issue): array => $this->normaliseIssue($issue, $requestTypeFieldId), $issues),
            'total' => $total,
        ];
    }

    /** @return array<string, mixed> */
    public function createIssue(
        string $projectKey,
        string $issueType,
        string $summary,
        string $description,
        ?string $dueDate,
        ?string $componentId = null,
        ?string $fixVersionId = null,
        ?string $reporter = null,
        ?string $assignee = null
    ): array
    {
        $fields = [
            'project' => ['key' => $projectKey],
            'issuetype' => ['name' => $issueType],
            'summary' => $summary,
            'description' => $description,
        ];
        if ($dueDate !== null) {
            $fields['duedate'] = $dueDate;
        }
        if ($componentId !== null) {
            $fields['components'] = [['id' => $componentId]];
        }
        if ($fixVersionId !== null) {
            $fields['fixVersions'] = [['id' => $fixVersionId]];
        }
        if ($reporter !== null) {
            $fields['reporter'] = ['name' => $reporter];
        }
        if ($assignee !== null) {
            $fields['assignee'] = ['name' => $assignee];
        }

        $created = $this->request('POST', '/rest/api/2/issue', [], ['fields' => $fields]);
        $key = (string) ($created['key'] ?? '');
        if ($key === '') {
            throw new RuntimeException('Jira не вернула ключ созданной заявки.');
        }

        return ['key' => $key, 'url' => $this->config['base_url'] . '/browse/' . rawurlencode($key)];
    }

    /** @return array{components: list<array{id: string, name: string}>, versions: list<array{id: string, name: string}>} */
    public function getCreateOptions(string $projectKey): array
    {
        $encodedKey = rawurlencode($projectKey);
        $components = $this->request('GET', '/rest/api/2/project/' . $encodedKey . '/components');
        $versions = $this->request('GET', '/rest/api/2/project/' . $encodedKey . '/versions');

        $normalise = static fn (array $item): array => [
            'id' => (string) ($item['id'] ?? ''),
            'name' => (string) ($item['name'] ?? ''),
        ];
        $availableVersions = array_filter(
            $versions,
            static fn (mixed $version): bool => is_array($version)
                && empty($version['archived'])
                && empty($version['released'])
        );

        return [
            'components' => array_values(array_map($normalise, array_filter($components, 'is_array'))),
            'versions' => array_values(array_map($normalise, $availableVersions)),
        ];
    }

    /** @return list<array<string, string>> */
    public function getLinkedIssues(string $issueKey): array
    {
        $issueKey = strtoupper(trim($issueKey));
        if (!preg_match('/^[A-Z][A-Z0-9_]+-\d+$/', $issueKey)) {
            throw new \InvalidArgumentException('Неверно указан ключ Jira.');
        }
        $issue = $this->request(
            'GET',
            '/rest/api/2/issue/' . rawurlencode($issueKey),
            ['fields' => 'issuelinks']
        );

        return $this->normaliseLinks($issue['fields']['issuelinks'] ?? []);
    }

    /** @return array{key: string, status: string} */
    public function completeIssue(string $issueKey, string $comment, string $actingUser): array
    {
        $issueKey = strtoupper(trim($issueKey));
        $comment = trim($comment);
        $actingUser = trim($actingUser);
        if (!preg_match('/^[A-Z][A-Z0-9_]+-\d+$/', $issueKey)) {
            throw new \InvalidArgumentException('Неверно указан ключ Jira.');
        }
        if ($comment === '' || mb_strlen($comment) > 10000) {
            throw new \InvalidArgumentException('Для выполнения заявки укажите комментарий длиной до 10000 символов.');
        }
        if ($actingUser === '' || mb_strlen($actingUser) > 255 || preg_match('/[\x00-\x1F\x7F]/u', $actingUser)) {
            throw new \InvalidArgumentException('Не удалось определить пользователя Jira для выполнения заявки.');
        }

        // Keep an explicit Jira mention in the body even when sudo appears to
        // succeed: some Jira installations silently ignore that parameter and
        // still record the action under the integration account.
        $safeJiraLogin = str_replace(['[', ']', "\r", "\n"], '', $actingUser);
        $attributedComment = "Комментарий от [~{$safeJiraLogin}]:\n\n{$comment}";

        try {
            return $this->performCompletion($issueKey, $attributedComment, ['sudo' => $actingUser]);
        } catch (RuntimeException $impersonationError) {
            // Not every Jira installation allows the integration account to
            // impersonate users. Retry under the integration account while
            // retaining the explicit attribution above.
            try {
                return $this->performCompletion($issueKey, $attributedComment);
            } catch (\Throwable $fallbackError) {
                throw new RuntimeException(
                    'Не удалось выполнить заявку от имени текущего пользователя или системной учётной записи: '
                    . $fallbackError->getMessage(),
                    0,
                    $impersonationError
                );
            }
        }
    }

    /**
     * @param array<string, string> $query
     * @return array{key: string, status: string}
     */
    private function performCompletion(string $issueKey, string $comment, array $query = []): array
    {
        $issue = $this->request('GET', '/rest/api/2/issue/' . rawurlencode($issueKey), $query + ['fields' => 'status']);
        $currentStatus = (string) ($issue['fields']['status']['name'] ?? '');
        if (in_array(mb_strtolower(trim($currentStatus)), ['выполнено', 'закрыт'], true)) {
            throw new \InvalidArgumentException('Заявка Jira уже выполнена или закрыта.');
        }

        $response = $this->request('GET', '/rest/api/2/issue/' . rawurlencode($issueKey) . '/transitions', $query + ['expand' => 'transitions.fields']);
        $transitions = is_array($response['transitions'] ?? null) ? $response['transitions'] : [];
        $transition = null;
        $transitionScore = -1;
        foreach ($transitions as $candidate) {
            $targetName = (string) ($candidate['to']['name'] ?? '');
            $category = (string) ($candidate['to']['statusCategory']['key'] ?? '');
            if ($category === 'done' || preg_match('/выполн|закры|решен/iu', $targetName)) {
                $normalisedTarget = mb_strtolower(trim($targetName));
                $candidateScore = match (true) {
                    $normalisedTarget === 'выполнено' => 300,
                    (bool) preg_match('/выполн/iu', $normalisedTarget) => 250,
                    in_array($normalisedTarget, ['done', 'completed'], true) => 200,
                    (bool) preg_match('/решен|resolved/iu', $normalisedTarget) => 150,
                    default => 100,
                };
                if ($candidateScore > $transitionScore) {
                    $transition = $candidate;
                    $transitionScore = $candidateScore;
                }
            }
        }
        $transitionId = (string) ($transition['id'] ?? '');
        if ($transitionId === '') {
            throw new RuntimeException('Для заявки Jira не найден доступный переход в выполненный статус.');
        }

        $payload = [
            'transition' => ['id' => $transitionId],
            'update' => ['comment' => [['add' => ['body' => $comment]]]],
        ];
        $completionFields = $this->completionFields($transition);
        if ($completionFields !== []) {
            $payload['fields'] = $completionFields;
        }

        $this->request('POST', '/rest/api/2/issue/' . rawurlencode($issueKey) . '/transitions', $query, $payload);

        return ['key' => $issueKey, 'status' => (string) ($transition['to']['name'] ?? 'Выполнено')];
    }

    /**
     * Jira workflows can expose a resolution selector on a completion
     * transition. Sending no value makes some Jira Server versions apply the
     * global default resolution, even when that resolution represents a
     * cancellation. Always select an explicitly successful resolution from
     * the values advertised by this particular transition instead.
     *
     * @param array<string, mixed> $transition
     * @return array<string, array{id: string}>
     */
    private function completionFields(array $transition): array
    {
        $fields = is_array($transition['fields'] ?? null) ? $transition['fields'] : [];
        $resolution = is_array($fields['resolution'] ?? null) ? $fields['resolution'] : null;
        if ($resolution === null) {
            return [];
        }

        $allowedValues = array_values(array_filter(
            is_array($resolution['allowedValues'] ?? null) ? $resolution['allowedValues'] : [],
            static fn (mixed $value): bool => is_array($value) && (string) ($value['id'] ?? '') !== ''
        ));
        if ($allowedValues === []) {
            if (!empty($resolution['required'])) {
                throw new RuntimeException('Переход Jira требует резолюцию, но не предлагает доступных значений.');
            }

            return [];
        }

        $selected = null;
        foreach ($allowedValues as $value) {
            $name = mb_strtolower(trim((string) ($value['name'] ?? '')));
            if (in_array($name, ['выполнен', 'выполнено', 'done', 'completed'], true)) {
                $selected = $value;
                break;
            }
        }
        if ($selected === null) {
            foreach ($allowedValues as $value) {
                $name = mb_strtolower(trim((string) ($value['name'] ?? '')));
                if (preg_match('/fixed|resolved|выполн|готов|решен|исправ/iu', $name)) {
                    $selected = $value;
                    break;
                }
            }
        }
        if ($selected === null) {
            throw new RuntimeException('Переход Jira не предлагает резолюцию «Выполнен».');
        }

        return ['resolution' => ['id' => (string) $selected['id']]];
    }

    /** @return array<string, mixed> */
    private function request(string $method, string $path, array $query = [], ?array $payload = null): array
    {
        $url = $this->config['base_url'] . $path;
        if ($query !== []) {
            $url .= '?' . http_build_query($query, '', '&', PHP_QUERY_RFC3986);
        }

        $handle = curl_init($url);
        curl_setopt_array($handle, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_HTTPAUTH => CURLAUTH_BASIC,
            CURLOPT_USERPWD => $this->config['username'] . ':' . $this->config['password'],
            CURLOPT_HTTPHEADER => ['Accept: application/json', 'Content-Type: application/json'],
            CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_TIMEOUT => (int) ($this->config['timeout'] ?? 20),
            CURLOPT_SSL_VERIFYPEER => (bool) ($this->config['verify_ssl'] ?? true),
        ]);
        if ($payload !== null) {
            curl_setopt($handle, CURLOPT_POSTFIELDS, json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR));
        }

        $body = curl_exec($handle);
        $status = (int) curl_getinfo($handle, CURLINFO_RESPONSE_CODE);
        $contentType = (string) curl_getinfo($handle, CURLINFO_CONTENT_TYPE);
        $curlError = curl_error($handle);
        curl_close($handle);

        $responseBody = (string) $body;
        foreach ([(string) $this->config['username'], (string) $this->config['password']] as $secret) {
            if ($secret !== '') {
                $responseBody = str_replace($secret, '[hidden]', $responseBody);
            }
        }
        $this->diagnostics = array_merge($this->diagnostics, [
            'method' => $method,
            'url' => $url,
            'httpStatus' => $status,
            'contentType' => $contentType,
            'curlError' => $curlError,
            'jiraResponse' => mb_substr($responseBody, 0, 4000),
        ]);

        if ($body === false) {
            throw new RuntimeException('Не удалось подключиться к Jira: ' . $curlError);
        }
        if ($status === 401 || $status === 403) {
            throw new RuntimeException('Jira отклонила учётные данные интеграции.', $status);
        }
        if ($status < 200 || $status >= 300) {
            $details = json_decode((string) $body, true);
            $messages = array_merge($details['errorMessages'] ?? [], array_values($details['errors'] ?? []));
            $suffix = $messages ? ': ' . implode('; ', array_map('strval', $messages)) : '';
            throw new RuntimeException('Jira вернула ошибку HTTP ' . $status . $suffix . '.', $status);
        }
        if (trim((string) $body) === '') {
            return [];
        }

        try {
            return json_decode($body, true, 512, JSON_THROW_ON_ERROR);
        } catch (JsonException $exception) {
            throw new RuntimeException('Jira вернула некорректный JSON.', 0, $exception);
        }
    }

    /** @return array<string, mixed> */
    private function normaliseIssue(array $issue, string $requestTypeFieldId = ''): array
    {
        $fields = $issue['fields'] ?? [];
        $assignee = $fields['assignee'] ?? null;
        $reporter = $fields['reporter'] ?? null;

        return [
            'key' => (string) ($issue['key'] ?? ''),
            'project' => strtolower((string) ($fields['project']['key'] ?? strtok((string) ($issue['key'] ?? ''), '-'))),
            'summary' => (string) ($fields['summary'] ?? 'Без названия'),
            'description' => $this->descriptionToText($fields['description'] ?? ''),
            'status' => (string) ($fields['status']['name'] ?? 'Без статуса'),
            'statusCategory' => (string) ($fields['status']['statusCategory']['key'] ?? ''),
            'priority' => (string) ($fields['priority']['name'] ?? 'Без приоритета'),
            'assignee' => $assignee ? [
                'name' => (string) ($assignee['displayName'] ?? $assignee['name'] ?? ''),
                'avatar' => (string) ($assignee['avatarUrls']['48x48'] ?? ''),
            ] : null,
            'reporter' => $reporter ? [
                'name' => (string) ($reporter['displayName'] ?? $reporter['name'] ?? ''),
                'avatar' => (string) ($reporter['avatarUrls']['48x48'] ?? ''),
            ] : null,
            'created' => (string) ($fields['created'] ?? ''),
            'updated' => (string) ($fields['updated'] ?? ''),
            'resolved' => (string) ($fields['resolutiondate'] ?? ''),
            'dueDate' => $fields['duedate'] ?? null,
            'type' => (string) ($fields['issuetype']['name'] ?? ''),
            'components' => array_values(array_filter(array_map(
                static fn (mixed $component): string => is_array($component) ? trim((string) ($component['name'] ?? '')) : '',
                is_array($fields['components'] ?? null) ? $fields['components'] : []
            ))),
            'requestType' => $this->requestTypeToText($requestTypeFieldId !== '' ? ($fields[$requestTypeFieldId] ?? '') : ''),
            'comments' => (int) ($fields['comment']['total'] ?? 0),
            'linkedIssues' => $this->normaliseLinks($fields['issuelinks'] ?? []),
            'url' => $this->config['base_url'] . '/browse/' . rawurlencode((string) ($issue['key'] ?? '')),
        ];
    }

    private function requestTypeToText(mixed $requestType): string
    {
        if (is_array($requestType)) {
            return trim((string) (
                $requestType['requestTypeName']
                ?? $requestType['requestType']['name']
                ?? $requestType['name']
                ?? $requestType['value']
                ?? ''
            ));
        }

        $value = trim((string) $requestType);
        return str_contains($value, '/') ? (string) substr($value, strrpos($value, '/') + 1) : $value;
    }

    private function getRequestTypeFieldId(): string
    {
        if ($this->requestTypeFieldId !== null) {
            return $this->requestTypeFieldId;
        }
        $this->requestTypeFieldId = '';
        $fields = $this->request('GET', '/rest/api/2/field');
        foreach ($fields as $field) {
            if (!is_array($field)) {
                continue;
            }
            $name = mb_strtolower(trim((string) ($field['name'] ?? '')));
            $isRequestType = str_contains($name, 'тип запроса')
                || (str_contains($name, 'request') && str_contains($name, 'type') && str_contains($name, 'customer'));
            if ($isRequestType) {
                $this->requestTypeFieldId = trim((string) ($field['id'] ?? ''));
                break;
            }
        }
        return $this->requestTypeFieldId;
    }

    /** @return list<array<string, string>> */
    private function normaliseLinks(mixed $links): array
    {
        if (!is_array($links)) {
            return [];
        }
        $normalised = [];
        foreach ($links as $link) {
            if (!is_array($link)) {
                continue;
            }
            $isOutward = isset($link['outwardIssue']);
            $linkedIssue = $isOutward ? ($link['outwardIssue'] ?? []) : ($link['inwardIssue'] ?? []);
            if (!is_array($linkedIssue) || empty($linkedIssue['key'])) {
                continue;
            }
            $linkedFields = $linkedIssue['fields'] ?? [];
            $linkType = is_array($link['type'] ?? null) ? $link['type'] : [];
            $normalised[] = [
                'key' => (string) $linkedIssue['key'],
                'summary' => (string) ($linkedFields['summary'] ?? ''),
                'status' => (string) ($linkedFields['status']['name'] ?? ''),
                'relationship' => (string) ($linkType[$isOutward ? 'outward' : 'inward'] ?? $linkType['name'] ?? ''),
                'url' => $this->config['base_url'] . '/browse/' . rawurlencode((string) $linkedIssue['key']),
            ];
        }

        return $normalised;
    }

    private function descriptionToText(mixed $description): string
    {
        if (is_string($description)) {
            return $description;
        }
        if (!is_array($description)) {
            return '';
        }

        $parts = [];
        $collect = function (array $node) use (&$collect, &$parts): void {
            if (isset($node['text']) && is_string($node['text'])) {
                $parts[] = $node['text'];
            }
            foreach ($node['content'] ?? [] as $child) {
                if (is_array($child)) {
                    $collect($child);
                }
            }
            if (in_array($node['type'] ?? '', ['paragraph', 'heading', 'listItem'], true)) {
                $parts[] = "\n";
            }
        };
        $collect($description);

        return trim(preg_replace('/[ \t]*\n[ \t]*/u', "\n", implode('', $parts)) ?? '');
    }
}
