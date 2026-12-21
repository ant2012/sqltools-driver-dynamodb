import { ILanguageServerPlugin } from '@sqltools/types';
import DynamoDBDriver from './driver';
import { DRIVER_ALIASES } from '../constants';

const plugin: ILanguageServerPlugin = {
  register(server) {
    DRIVER_ALIASES.forEach(({ value }) => {
      server.getContext().drivers.set(value, DynamoDBDriver as any);
    });
  },
};

export default plugin;
