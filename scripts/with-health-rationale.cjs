const { withMainActivity } = require('@expo/config-plugins');

module.exports = function withHealthRationale(config) {
  return withMainActivity(config, (mod) => {
    const source = mod.modResults.contents;
    if (source.includes('healthRationaleIntent(')) return mod;
    if (mod.modResults.language !== 'kt' || !source.includes('super.onCreate(null)')) {
      throw new Error('Health Connect rationale hook requires the Expo Kotlin MainActivity.');
    }
    mod.modResults.contents = source.replace(
      '    super.onCreate(null)',
      '    setIntent(healthRationaleIntent(intent))\n    super.onCreate(null)',
    ).replace(
      '  override fun onCreate(',
      `  private fun healthRationaleIntent(incoming: android.content.Intent): android.content.Intent =
    when (incoming.action) {
      "androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE",
      "android.intent.action.VIEW_PERMISSION_USAGE" ->
        android.content.Intent(incoming).apply {
          action = android.content.Intent.ACTION_VIEW
          data = android.net.Uri.parse("now:///privacy")
        }
      else -> incoming
    }

  override fun onNewIntent(intent: android.content.Intent) {
    val next = healthRationaleIntent(intent)
    setIntent(next)
    super.onNewIntent(next)
  }

  override fun onCreate(`,
    );
    return mod;
  });
};
