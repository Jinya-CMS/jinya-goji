import jasmineReporters from 'jasmine-reporters';

jasmine.getEnv().addReporter(
  new jasmineReporters.JUnitXmlReporter({
    savePath: 'tests/designer-unit/test-results',
    filePrefix: 'junit',
    consolidateAll: true,
  }),
);
