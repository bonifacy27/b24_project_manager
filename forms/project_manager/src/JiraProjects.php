<?php

declare(strict_types=1);

namespace ProjectManager;

use Bitrix\Main\Config\Option;
use InvalidArgumentException;

final class JiraProjects
{
    private const DEFAULTS = ['ODS', 'SSIS', 'DITSD'];
    private const MODULE = 'project_manager';
    private const OPTION = 'jira_projects';

    public static function normalize(string $key): string
    {
        $key = strtoupper(trim($key));
        if ($key === 'ALL' || !preg_match('/^[A-Z][A-Z0-9_]{1,39}$/D', $key)) {
            throw new InvalidArgumentException('Укажите ключ Jira из 2–40 латинских букв, цифр или подчёркиваний. Первый символ — буква. ALL зарезервирован.');
        }
        return $key;
    }

    public static function personalKeys(int $userId): ?array
    {
        return \CUserOptions::GetOption(self::MODULE, self::OPTION, null, $userId);
    }

    public static function active(?int $userId = null): array
    {
        $stored = class_exists(Option::class) ? Option::get(self::MODULE, self::OPTION, '', false) : '';
        $keys = $stored === '' ? self::DEFAULTS : json_decode($stored, true, 512, JSON_THROW_ON_ERROR);
        if ($userId !== null) {
            $keys = self::personalKeys($userId) ?? $keys;
        }
        $projects = [];
        foreach ($keys as $key) {
            $key = self::normalize($key);
            $projects[strtolower($key)] = ['key' => $key, 'issue_type' => 'Задача'] + match ($key) {
                'ODS' => ['required_create_fields' => ['component', 'fixVersion'], 'use_current_user' => true],
                'DITSD' => ['read_only' => true],
                default => [],
            };
        }
        return $projects;
    }

    public static function save(array $projects, ?int $userId = null): void
    {
        if ($userId !== null) {
            \CUserOptions::SetOption(self::MODULE, self::OPTION, array_column($projects, 'key'), false, $userId);
            return;
        }
        Option::set(self::MODULE, self::OPTION, json_encode(array_column($projects, 'key'), JSON_THROW_ON_ERROR));
    }

    public static function resetPersonal(int $userId): void
    {
        \CUserOptions::DeleteOption(self::MODULE, self::OPTION, false, $userId);
    }

    public static function jql(string $key): string
    {
        $key = self::normalize($key);
        $resolution = $key === 'DITSD' ? 'resolution = Unresolved'
            : '(resolution = Unresolved OR (resolved >= -3w AND resolved <= 1w))';
        return 'project = "' . $key . '" AND assignee = %s AND ' . $resolution . ' ORDER BY updated DESC';
    }
}
