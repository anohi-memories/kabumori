// Resolved only by the dedicated QA Metro profile. The standard Expo entry uses Expo Router.
import { buildTarget } from '@postona-qa/build-target';
import { launchInitialConsentQa } from './entry';

launchInitialConsentQa(buildTarget);
