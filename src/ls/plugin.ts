import { ILanguageServerPlugin } from '@sqltools/types';
import DynamoDBDriver from './driver';
import { setReportSink } from './report';
import { DRIVER_ALIASES } from '../constants';
import { ERROR_REPORT_NOTIFICATION } from '../error-reports';

const plugin: ILanguageServerPlugin = {
  register(server) {
    // Failures go to the extension, which decides whether to report them (src/extension.ts).
    setReportSink((payload) => server.sendNotification(ERROR_REPORT_NOTIFICATION, payload));
    DRIVER_ALIASES.forEach(({ value }) => {
      server.getContext().drivers.set(value, DynamoDBDriver as never);
    });
  },
};

export default plugin;
