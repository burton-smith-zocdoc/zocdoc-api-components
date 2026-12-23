import { project } from '@zocdoc/api-primitive-components';
import { ZdProviderResults } from './provider-results.js';

project.scope.registerComponent(ZdProviderResults);

export { ZdProviderResults };
export type {
  PageChangeDetail,
  ProviderAnnotation,
  ProviderDaySelectDetail,
  ProviderSlotSelectDetail,
  ProviderSelectDetail,
  ZdProviderResultsEventMap,
} from './provider-results.js';
