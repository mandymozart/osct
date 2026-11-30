<?php
declare(strict_types=1);

/**
 * The haptic module's authored contract (#443), as shared/types/vibration-pattern.ts and shared/types/sound.ts
 * (`hapticRoutes`) take it: `values.pattern` is canonical comma-separated milliseconds, and each reserved `ui.<cue>`
 * source has at most one haptic wire in a graph.
 */
final class Haptics
{
    public const CUES = ['ui.tick', 'ui.tap', 'ui.found', 'ui.unlock'];

    /** Whole-string ASCII grammar: 1–15 tokens [1-9][0-9]{0,2}, odd count, each ≤ 500 ms, total ≤ 2000 ms */
    public static function validPattern(mixed $text): bool
    {
        if (!is_string($text) || strlen($text) > 59 || preg_match('/[^0-9,]/', $text)) return false;
        $tokens = explode(',', $text);
        if (count($tokens) > 15 || count($tokens) % 2 !== 1) return false;
        $total = 0;
        foreach ($tokens as $token) {
            if (!preg_match('/^[1-9][0-9]{0,2}$/D', $token)) return false;
            $ms = (int) $token;
            $total += $ms;
            if ($ms > 500 || $total > 2000) return false;
        }
        return true;
    }

    /** The haptic placement a link's destination resolves to (through compound aliases), or null */
    public static function destination(stdClass $sound, mixed $to): ?string
    {
        if (!$to instanceof stdClass || !is_string($to->at ?? null) || !is_string($to->item ?? null)) return null;
        $port = $to;
        $seen = [];
        $compounds = $sound->compounds ?? new stdClass();
        while (isset($compounds->{$port->at})) {
            if (isset($seen[$port->at])) return null;
            $seen[$port->at] = true;
            $group = $compounds->{$port->at};
            $next = $group->interface->{$port->item} ?? null;
            if (!$next instanceof stdClass || !in_array($next->at ?? null, $group->members ?? [], true)) return null;
            $port = $next;
        }
        $module = $sound->modules->{$port->at} ?? null;
        return $module instanceof stdClass && ($module->module ?? null) === 'haptic' && $port->item === 'trigger' ? $port->at : null;
    }

    /** @return list<string> the reserved sources with more than one haptic wire */
    public static function ambiguous(stdClass $sound): array
    {
        $count = [];
        foreach ($sound->links ?? [] as $link) {
            $from = $link->from ?? null;
            if (!$from instanceof stdClass || !in_array($from->event ?? null, self::CUES, true) || property_exists($from, 'at')) continue;
            if (self::destination($sound, $link->to ?? null) !== null) $count[$from->event] = ($count[$from->event] ?? 0) + 1;
        }
        return array_keys(array_filter($count, static fn(int $n): bool => $n > 1));
    }

    /** Publish (#443): every haptic's pattern and one haptic wire per cue, in the experience's and each scene's graph */
    public static function validate(stdClass $configuration): void
    {
        $scopes = ['experience' => $configuration->experience ?? null];
        foreach ($configuration->scenes ?? [] as $i => $scene) $scopes["scenes[$i]"] = $scene;
        foreach ($scopes as $at => $scope) {
            $sound = $scope->logic->sound ?? null;
            if (!$sound instanceof stdClass) continue;
            foreach ($sound->modules ?? [] as $address => $module) {
                if (($module->module ?? null) !== 'haptic' || !($module->values ?? null) instanceof stdClass) continue;
                if (property_exists($module->values, 'pattern') && !self::validPattern($module->values->pattern)) {
                    throw new ApiError(422, 'invalid-haptic', "$at.logic.sound.modules.$address.values.pattern: invalid vibration pattern.");
                }
            }
            foreach (self::ambiguous($sound) as $source) {
                throw new ApiError(422, 'invalid-haptic', "$at.logic.sound.links: $source has more than one haptic wire – one replaces the cue's vibration.");
            }
        }
    }
}
