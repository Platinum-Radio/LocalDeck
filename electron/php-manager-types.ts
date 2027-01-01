export type PhpConfig={version:string;follow:boolean;memory:number;upload:number;timeout:number;errors:boolean;xdebug:boolean;extensions:Record<string,boolean>;ini:string}
export type PhpScan={blocked:string[];warnings:string[];notes:string[];recommended:string;checked:number;extensions:{name:string;enabled:boolean;available:boolean}[];xdebugAvailable:boolean}
export type PhpRequest={op:'info'|'scan'|'apply'|'trial'|'undo'|'install'|'restore';id:string;config?:PhpConfig;deep?:boolean;at?:string;hash?:string}
export type PhpResult={current:PhpConfig;versions:{version:string;label:string}[];history:{at:string;config:PhpConfig}[];scan?:PhpScan;trialUntil?:string;defaultVersion:string;message?:string}
