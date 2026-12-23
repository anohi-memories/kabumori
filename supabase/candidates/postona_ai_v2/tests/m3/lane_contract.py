"""Transport-independent design oracle for the future M3b lane adapter.

The same adapter protocol can wrap the fixed runtime after delivery. No
product imports or external calls are made here. This module is executable
as a self-test using its deterministic local doubles only.
"""
from dataclasses import dataclass,field

@dataclass
class Trace:
    events:list=field(default_factory=list)
    def append(self,name):self.events.append(name)
    def count(self,name):return self.events.count(name)

def verify(trace, scenario):
    expected={
        'start_lost':{'start':1,'credential':0,'send':0,'complete':0},
        'credential_lost':{'start':1,'credential':1,'send':0,'complete':0},
        'complete_lost':{'start':1,'credential':1,'send':1,'complete':3},
        'threads_stop':{'start':1,'credential':1,'identity':1,'draft':1,'publish_check':1,'publish':0,'complete':1},
        'generation_save_lost':{'claim':1,'generate':1,'save':2},
    }[scenario]
    for event,count in expected.items():
        assert trace.count(event)==count,(scenario,event,count,trace.events)
    if scenario=='threads_stop':
        assert trace.events.index('draft')<trace.events.index('publish_check')<trace.events.index('complete'),trace.events

def verify_budget_and_isolation(trace):
    # Timed-out generation must not prevent the independent send/refresh lane.
    for event in ('generation_sweep','send_sweep','refresh_sweep','send_tick','refresh_tick'):
        assert trace.count(event)==1,(event,trace.events)
    assert 'start_after_30s_budget' not in trace.events
    assert 'external_real_call' not in trace.events

def selftest():
    examples={
        'start_lost':['start'],
        'credential_lost':['start','credential'],
        'complete_lost':['start','credential','send','complete','complete','complete'],
        'threads_stop':['start','credential','identity','draft','publish_check','complete'],
        'generation_save_lost':['claim','generate','save','save'],
    }
    for name,events in examples.items():
        verify(Trace(events),name)
        # Deliberately append a forbidden repeated transport operation.
        wrong='publish' if name=='threads_stop' else 'generate' if name=='generation_save_lost' else 'send'
        try:verify(Trace(events+[wrong]),name)
        except AssertionError:pass
        else:raise AssertionError('oracle failed to detect '+name)
    print('lane trace oracle self-test: 5 positive + 5 negative PASS; product binding NOT_RUN')

if __name__=='__main__':selftest()
