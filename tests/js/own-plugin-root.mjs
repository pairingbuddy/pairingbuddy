// Import this first in a test that hands the gate this checkout's own pb command: a CLAUDE_PLUGIN_ROOT inherited from the
// session running the suite would have the gate compare against that other plugin.
delete process.env.CLAUDE_PLUGIN_ROOT;
