export const eventLabels = {
  activate: 'plugins.log.activate',
  disable: 'plugins.log.disable',
  update: 'plugins.log.update',
  rollback: 'plugins.log.rollback',
  revoke: 'plugins.log.revoke',
  error: 'plugins.log.error',
} as const;
export const diagnosticLabels = {
  incompatible_runtime: 'plugins.log.incompatible',
  download_failed: 'plugins.log.download',
  activation_failed: 'plugins.log.activation',
  invalid_package: 'plugins.log.invalid',
  conflict: 'plugins.log.conflict',
  restore_failed: 'plugins.log.restore',
  hook_failed: 'plugins.log.hook',
  resource_failed: 'plugins.log.resource',
  cleanup_failed: 'plugins.log.cleanup',
  check_failed: 'plugins.log.check',
  http_failed: 'plugins.log.http',
  tool_failed: 'plugins.log.tool',
} as const;
