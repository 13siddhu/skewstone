-- Liquid Glass per section type (ADR 0027): off and/or a tint, as JSON. Null means on with the theme's colour.
-- Additive: a nullable column. A build from before this ignores it.
ALTER TABLE `component_settings` ADD `glass` text;
