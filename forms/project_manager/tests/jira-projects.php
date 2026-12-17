<?php
declare(strict_types=1);

namespace Bitrix\Main\Config;

use ProjectManager\JiraProjects;

require_once dirname(__DIR__) . '/src/JiraProjects.php';

// Stand-in for Bitrix when running this test from the command line.
final class Option
{
    private static array $values = [];

    public static function get(string $module, string $name, string $default, bool $site): string
    {
        return self::$values[$module][$name] ?? $default;
    }

    public static function set(string $module, string $name, string $value): void
    {
        self::$values[$module][$name] = $value;
    }
}

function check(bool $condition): void
{
    if (!$condition) {
        throw new \RuntimeException('Jira project test failed');
    }
}

$initial = JiraProjects::active();
check(array_keys($initial) === ['ods', 'ssis', 'ditsd']);
check($initial['ditsd']['read_only'] && $initial['ods']['use_current_user']);
JiraProjects::save([]);
check(JiraProjects::active() === []);
JiraProjects::save([['key' => JiraProjects::normalize(' test_2 ')]]);
check(JiraProjects::active()['test_2']['key'] === 'TEST_2');
check(str_contains(JiraProjects::jql('TEST_2'), 'project = "TEST_2"'));
check(!str_contains(JiraProjects::jql('DITSD'), 'resolved >='));
JiraProjects::save($initial);
check(JiraProjects::active() === $initial);
foreach (['', 'all', '12', 'A-B', 'ABC" OR "XYZ'] as $invalid) {
    try {
        JiraProjects::normalize($invalid);
        throw new \RuntimeException('Invalid key accepted');
    } catch (\InvalidArgumentException) {
    }
}
echo "Jira projects OK\n";

final class UserOptions
{
    private static array $values = [];

    public static function GetOption($module, $name, $default, $id)
    {
        return self::$values[$id][$module][$name] ?? $default;
    }

    public static function SetOption($module, $name, $value, $common, $id): void
    {
        check(!$common);
        self::$values[$id][$module][$name] = $value;
    }

    public static function DeleteOption($module, $name, $common, $id): void
    {
        check(!$common);
        unset(self::$values[$id][$module][$name]);
    }
}

class_alias(UserOptions::class, 'CUserOptions');
check(JiraProjects::active(11) === $initial);
JiraProjects::save([['key' => 'TEAM']], 11);
check(array_keys(JiraProjects::active(11)) === ['team']);
check(JiraProjects::active(22) === $initial);
JiraProjects::save([], 22);
JiraProjects::save([['key' => 'NEW']]);
check(JiraProjects::active(22) === []);
check(array_keys(JiraProjects::active(11)) === ['team']);
JiraProjects::resetPersonal(11);
check(JiraProjects::active(11) === JiraProjects::active());
check(JiraProjects::active(22) === []);
echo "Personal projects OK\n";
